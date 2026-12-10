#!/usr/bin/env python3
"""Qualify a reviewed swissBUILDINGS3D 3.0 tile and prepare an offline recipe.

Only explicit flags enable the pinned PROJ grid download and six REFRAME
requests. The latter check coordinate conversion, not surveyed accuracy.
"""
import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import tempfile
from urllib.parse import urlencode
from urllib.request import Request, build_opener

import numpy as np
from pyproj import CRS, Transformer, datadir, network
from shapely.geometry import MultiPoint, Point, Polygon
from shapely.ops import transform as transform_shape
import regional as r
from fiona.errors import FionaError
from pyproj.exceptions import ProjError

GRID = 'ch_swisstopo_chgeo2004_ETRS89_LN02.tif'
GRID_SHA256 = 'ec9638c152f4519278b3e7a781d1a7c2769bd54de39accec099bd5036f4fd214'
DATASET = 'ch.swisstopo.swissbuildings3d_3_0'
ADAPTER = dict(layer='Building_solid', idField='UUID', geometryMode='surfaces',
               crs='EPSG:2056+5728', vertical='compound')


def install_grid(allow_download=False):
    """Use the same pinned upstream file as the existing bundled LN02 grid."""
    folder = Path(datadir.get_user_data_dir())
    path = folder / GRID
    if not path.exists():
        r.require(allow_download, 'LN02 grid missing; rerun with --install-grid')
        folder.mkdir(parents=True, exist_ok=True)
        with build_opener(r.NoRedirect()).open(Request('https://cdn.proj.org/' + GRID,
                headers={'Accept-Encoding': 'identity'}), timeout=30) as resp:
            r.require(resp.status == 200, 'Unexpected grid response')
            blob = resp.read(2*r.MIB+1)
        import hashlib
        r.require(len(blob) <= 2*r.MIB and hashlib.sha256(blob).hexdigest() == GRID_SHA256,
                  'LN02 grid checksum or size mismatch; no grid installed')
        # Exclusive publication: never overwrite a local grid.
        with path.open('xb') as stream:
            stream.write(blob)
    r.require(path.is_file() and path.stat().st_size <= 2*r.MIB and r.sha(path) == GRID_SHA256,
              'Existing LN02 grid differs from pinned source; inspect it manually')
    return path


def reference_xyz(source, get=r.fetch):
    """LN02 -> Bessel -> ETRS89/WGS84 (REFRAME). Keep raw responses."""
    root = r.registry.load()['services']['geodesy']
    r.require(root == 'https://geodesy.geo.admin.ch', 'Unexpected REFRAME origin')
    evidence = []
    xyz = list(map(float, source))
    for endpoint in ('ln02tobessel', 'lv95towgs84'):
        url = root + '/reframe/' + endpoint + '?' + urlencode(dict(
            easting=f'{xyz[0]:.6f}', northing=f'{xyz[1]:.6f}',
            altitude=f'{xyz[2]:.6f}', format='json'))
        raw = get(url)
        r.require(len(raw) <= 65536, 'Unexpected REFRAME response size')
        response = json.loads(raw)
        result = [float(response[k]) for k in ('easting','northing','altitude')]
        r.require(all(math.isfinite(v) for v in result), 'Invalid REFRAME result')
        if endpoint == 'ln02tobessel':
            r.require(math.hypot(result[0]-xyz[0], result[1]-xyz[1]) <= .01,
                      'REFRAME height operation changed horizontal coordinates')
        else:
            r.require(5 < result[0] < 12 and 45 < result[1] < 49 and -1000 < result[2] < 10000,
                      'REFRAME returned unexpected geographic coordinates')
        evidence.append({'url':url,'response':response})
        xyz = result
    return {'source':list(map(float,source)), 'wgs84':xyz, 'evidence':evidence}


def finite_attribute(value):
    return value if value is None or isinstance(value,(str,int)) or isinstance(value,float) and math.isfinite(value) else None


def roof_control(polygons, region):
    """A candidate on the upper source surface, never a bbox or roof attribute."""
    faces = []
    for rings in polygons:
        xyz = np.asarray([p for ring in rings for p in ring[:-1]], dtype=float)
        if len(xyz) < 3:
            continue
        poly = Polygon([p[:2] for p in rings[0]], [[p[:2] for p in ring] for ring in rings[1:]])
        if not poly.is_valid or poly.area < 1e-6:
            continue
        origin = xyz[:, :2].mean(axis=0)
        design = np.column_stack([xyz[:, :2] - origin, np.ones(len(xyz))])
        coeff, _, rank, _ = np.linalg.lstsq(design, xyz[:, 2], rcond=None)
        if rank != 3 or np.max(np.abs(design @ coeff - xyz[:, 2])) > .02:
            # A nonplanar projected surface might occlude a candidate.
            # Conservatively reject the building instead of guessing the roof.
            return None
        faces.append((poly, origin, coeff))
    def height(face, point):
        _, origin, coeff = face
        return float(np.dot([point.x-origin[0], point.y-origin[1], 1], coeff))
    candidates = []
    for face in faces:
        poly, _, _ = face
        if poly.area < 4:
            continue
        p = poly.representative_point()
        if not region.covers(p) or poly.boundary.distance(p) < .25:
            continue
        z = height(face, p)
        if any(other[0].covers(p) and height(other,p)>z+.02 for other in faces):
            continue
        candidates.append((z, poly.area, p.x, p.y))
    if not candidates:
        return None
    z, _, x, y = max(candidates)
    return [x, y, z]


def scan_buildings(acquired, report, *, stream_controls=False):
    """Read actual features within AOI, not the advertised layer schema only."""
    r.require(acquired.get('schemaVersion') == 2 and len(acquired.get('sources', [])) == 1,
              'Select one reviewed swissBUILDINGS3D 3.0 GDB tile')
    row = acquired['sources'][0]
    r.require(row['key'] == 'buildingDownload3' and row['dataset'] == DATASET and
              row['asset'].endswith('_2056_5728.gdb.zip'), 'Expected official LV95/LN02 FileGDB asset')
    r.acquisition_rights(row['rights']); r.allowed_asset(row['href'], DATASET)
    path = Path(row['path'])
    r.require(path.is_file() and 0 < path.stat().st_size <= r.MAX_FILE and r.sha(path) == row['sha256'],
              'Local source missing or SHA-256 mismatch')
    if row.get('checksum') is not None:
        r.require(row['checksum'].lower() == '1220'+row['sha256'], 'STAC checksum mismatch')
    aoi = r.area(acquired); forward = Transformer.from_crs(4326,2056,always_xy=True)
    region = transform_shape(forward.transform,aoi)
    rows=[]; seen=set(); issues=[]; scanned=0; vertices=0; types={}
    report.update(sourceSha256=row['sha256'], item=row['item'], layer=ADAPTER['layer'],
                  area=acquired['area'], sourceCrs=ADAPTER['crs'], buildings=rows, issues=issues)
    with tempfile.TemporaryDirectory() as scratch:
        for f in r.vector_features(path, ADAPTER, region.bounds, Path(scratch)):
            scanned+=1; props=f['properties']; ident=props.get('UUID')
            try:
                geom=f['geometry']; r.require(geom is not None, 'Missing geometry')
                typ=geom.type; types[typ]=types.get(typ,0)+1
                r.require(typ in ('Polygon','MultiPolygon'), f'Unsupported solid representation: {typ}')
                polygons=[geom.coordinates] if typ=='Polygon' else geom.coordinates
                r.require(0<len(polygons)<=2048,'Excessive surface count')
                raw=[p for rings in polygons for ring in rings for p in ring]
                r.require(0<len(raw)<=100000,'Invalid solid vertex count')
                xyz=np.asarray(raw,dtype=float)
                r.require(xyz.ndim==2 and xyz.shape[1]==3 and np.isfinite(xyz).all(),'Expected finite XYZ coordinates')
                hull=MultiPoint(xyz[:,:2]).convex_hull
                if not region.intersects(hull): continue
                r.require(isinstance(ident,str) and ident.strip() and ident not in seen,'Missing or duplicate UUID in AOI')
                r.require(hull.geom_type=='Polygon' and xyz[:,2].max()>xyz[:,2].min(),'Invalid building volume')
                r.require(all(len(ring)>=4 and tuple(ring[0])==tuple(ring[-1]) for rings in polygons for ring in rings),'Unclosed source ring')
                seen.add(ident); vertices+=len(raw)
                r.require(len(rows)<1024 and vertices<=1000000,'Qualification vertex/building budget exceeded')
                rows.append({'uuid':ident,'egid':props.get('EGID'),'buildingUnit':props.get('GEBAEUDEEINHEIT'),
                             'type':typ,'surfaces':len(polygons),'vertices':len(raw),
                             'minLn02M':float(xyz[:,2].min()),'maxLn02M':float(xyz[:,2].max()),
                             'reportedRoofMaxM':finite_attribute(props.get('DACH_MAX')),'reportedGroundM':finite_attribute(props.get('GELAENDEPUNKT'))})
                if stream_controls:
                    rows[-1]['roofControlSource'] = roof_control(polygons, region)
            except (ValueError,TypeError,KeyError) as error:
                issues.append({'featureId':str(f.id),'uuid':ident,'error':str(error)})
                if len(issues)>=32: break
    report.update(bboxFeatures=scanned, geometryTypes=types, selectedBuildings=len(rows), sourceVertices=vertices)
    r.require(not issues,'Unqualified solid geometry; see qualification report')
    r.require(rows,'No buildings in selected region; choose another reviewed AOI')
    return row, region, rows


def streamed_controls(acquired, report):
    """Offline candidate controls tied to the checked source tile and grid."""
    row, region, buildings = scan_buildings(acquired, report, stream_controls=True)
    grid = install_grid(False)
    lon, lat = Transformer.from_crs(2056, 4326, always_xy=True).transform(region.centroid.x, region.centroid.y)
    tr = r.CanonicalFrame([lon, lat, 0]).transformer(CRS(ADAPTER['crs']), 4979)
    controls = []
    for building in sorted(buildings, key=lambda b: b['uuid']):
        source = building.get('roofControlSource')
        if source is None:
            continue
        lon, lat, height = map(float, tr.transform(*source, errcheck=True))
        r.require(all(math.isfinite(v) for v in (lon,lat,height)), 'Invalid roof control transformation')
        controls.append(dict(featureProperty='UUID', featureId=building['uuid'],
                             longitude=lon, latitude=lat, sourceEllipsoidHeightM=height,
                             sourceLn02M=source[2], sourceLv95=source, egid=building['egid']))
    r.require(len(controls)>=3,'Fewer than three usable roof controls; select a larger reviewed AOI')
    # Farthest-point selection, deterministic and bounded for interactive probes.
    selected=[controls.pop(0)]
    while controls and len(selected)<64:
        idx=max(range(len(controls)),key=lambda i:min(math.hypot(controls[i]['sourceLv95'][0]-p['sourceLv95'][0],controls[i]['sourceLv95'][1]-p['sourceLv95'][1]) for p in selected))
        selected.append(controls.pop(idx))
    report.update(streamControls=selected,streamControlSource=dict(item=row['item'],sha256=row['sha256'],gridSha256=GRID_SHA256,
        grid=str(grid),method='source upper planar surface / offline PROJ',qualification='candidate-only; verify stream edition and feature identity'))


def prepare(acquired, report, *, approve_redistribution=False, install=False, get=r.fetch):
    network.set_network_enabled(False)
    row, region, buildings = scan_buildings(acquired,report)
    r.require(approve_redistribution,'Portable package requires --approve-redistribution after licence review')
    grid=install_grid(install)
    # The origin is a nearby numeric reference, not an asserted ground survey.
    z=float(np.median([b['minLn02M'] for b in buildings]))
    center=region.centroid
    # Keep reference positions well inside the AOI. Use independent software
    # evaluations of three non-collinear coordinates, not claimed field measurements.
    west,south,east,north=region.bounds
    dx=(east-west)*.15; dy=(north-south)*.15
    points=[[center.x,center.y,z],[center.x+dx,center.y,z+10],[center.x,center.y+dy,z+20]]
    r.require(all(region.covers(Point(*p[:2])) for p in points),'Reference points outside AOI; use compact region')
    lon,lat=Transformer.from_crs(2056,4326,always_xy=True).transform(center.x,center.y)
    frame=r.CanonicalFrame([lon,lat,0]) # temporary reference for selecting the offline operation only
    tr=frame.transformer(CRS(ADAPTER['crs']),4979)
    checks=[reference_xyz(p,get) for p in points]
    anchor=list(map(float,tr.transform(*points[0],errcheck=True)))
    frame=r.CanonicalFrame(anchor)
    actual=frame.convert(points,ADAPTER); expected=frame.from_geo([c['wgs84'] for c in checks]); errors=np.linalg.norm(actual-expected,axis=1)
    report.update(grid={'path':str(grid),'sha256':GRID_SHA256},referenceMethod='official-reframe-comparison-not-field-survey',
                  referenceChecks=checks, referenceErrorsM=errors.tolist(), maxReferenceErrorM=float(errors.max()),
                  anchor=anchor, anchorMethod='AOI centroid at median source minimum LN02 height; not surveyed ground')
    r.require(float(errors.max())<=.5,'Offline PROJ differs from REFRAME by >0.5 m; see report')
    # Pin actual item and source metadata. Keep coverage and replacement unconfirmed.
    config=dict(id='aargau-reference-1090-13' if row['item']=='swissbuildings3d_3_0_2024_1090-13' else row['item'],
                name='Swiss building reference '+row['item'],area=acquired['area'], anchor=anchor,
                coverageConfirmed=False, buildingReplacement=False,
                editions={row['item']:row['item']+' (STAC '+row['properties']['datetime']+')'},
                redistributionAllowed={'buildingDownload3':True},
                adapters={'buildingDownload3':dict(ADAPTER,checkpoints=checks,checkpointToleranceM=.5,
                    checkpointMethod='official-reframe-comparison',heightGridSha256=GRID_SHA256)})
    return r.make_recipe(config,acquired)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('acquired',type=Path);p.add_argument('recipe',type=Path);p.add_argument('--report',type=Path,required=True)
    p.add_argument('--inspect-only',action='store_true',help='Read actual feature geometry without network or recipe output')
    p.add_argument('--stream-controls',action='store_true',help='With --inspect-only: derive candidate upper-surface controls using the existing pinned grid')
    p.add_argument('--live-reframe',action='store_true',help='Allow six reference transformation requests')
    p.add_argument('--install-grid',action='store_true',help='Allow download of the pinned PROJ height grid')
    p.add_argument('--approve-redistribution',action='store_true',help='Confirm reviewed source licence allows portable output')
    a=p.parse_args();report={'schemaVersion':1,'checkedUtc':datetime.now(timezone.utc).isoformat()}
    if a.stream_controls and not a.inspect_only:p.error('--stream-controls requires --inspect-only')
    if a.report.resolve()==a.recipe.resolve() or a.report.exists() or (not a.inspect_only and a.recipe.exists()):p.error('Output already exists; choose new filenames')
    try:
        acquired=r.read_json(a.acquired)
        network.set_network_enabled(False)
        if a.inspect_only:
            if a.stream_controls: streamed_controls(acquired,report)
            else: scan_buildings(acquired,report)
        else:
            r.require(a.live_reframe,'Explicit --live-reframe required for reference checks')
            recipe=prepare(acquired,report,approve_redistribution=a.approve_redistribution,install=a.install_grid)
            r.write_json(a.recipe,recipe)
        report['state']='reference-checked' if not a.inspect_only else 'inspected'
    except (OSError,ValueError,KeyError,TypeError,RuntimeError,FionaError,ProjError) as error:
        report.update(state='incomplete',error=f'{type(error).__name__}: {error}')
    r.write_json(a.report,report);print(f'Wrote {a.report}')
    if report['state']=='incomplete':p.exit(2,report['error']+'\n')
    if not a.inspect_only:print(f'Wrote {a.recipe}; run regional.py build offline')

if __name__=='__main__':main()

#!/usr/bin/env python3
"""Opt-in regional developer pipeline. Discovery/acquisition are separate from offline builds."""
import argparse
import copy
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import tempfile
import time
from urllib.parse import urlencode, urlsplit, unquote
from urllib.request import Request, build_opener
import zipfile

import numpy as np
from pyproj import CRS, Transformer, datadir, network, __version__ as proj_version
import shapely
from shapely.geometry import shape, box, Point, Polygon, MultiPoint, mapping
from shapely.ops import transform as transform_shape
import convert
import regional_appearance
from json_input import read_json

DATA = Path(__file__).resolve().parents[2] / 'data'
sys.path.insert(0, str(DATA))
import generate_swiss_geospatial_sources as registry
from check_swiss_geospatial_providers import fetch, next_page, NoRedirect

MIB = 1024**2
MAX_FILE = 512*MIB
MAX_TOTAL = 1024*MIB
MAX_ASSETS = 64
MAX_PAGES = 16
ALLOWED = {'buildingDownload2', 'buildingDownload3', 'terrainRaster', 'satelliteRaster', 'tlmDownload', 'surfaceLidar'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def write_json(path, data):
    with path.open('x', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2, allow_nan=False)
        f.write('\n')


def reviewed_text(value):
    return isinstance(value, str) and bool(value.strip()) and not value.startswith(('REVIEW_', 'TODO', 'REPLACE_'))


def licence_review(row):
    require(all(reviewed_text(row.get(k)) for k in ('author', 'license', 'attribution', 'licenseUrl', 'licenseReviewedOn')), 'Explicit source licence review and attribution required')
    registry.validate_url(row['licenseUrl'])
    datetime.fromisoformat(row['licenseReviewedOn'])


def rights(row):
    licence_review(row)
    require(reviewed_text(row.get('edition')) and row.get('redistributionAllowed') is True, 'Explicit source edition and redistribution permission required for portable package output')


def acquisition_rights(row):
    licence_review(row)
    require(row.get('downloadAllowed') is True, 'Explicit download permission required')


def area(recipe):
    raw = recipe['area']
    require(len(raw) == 1, 'Choose one area selector')
    if 'centerRadius' in raw:
        lon, lat, radius = raw['centerRadius']
        require(5 < lon < 12 and 45 < lat < 49 and 1 <= radius <= 250, 'Swiss centre/radius outside small-region limits (250 m)')
        t = Transformer.from_crs(4326, 2056, always_xy=True)
        back = Transformer.from_crs(2056, 4326, always_xy=True)
        poly = transform_shape(back.transform, Point(*t.transform(lon, lat)).buffer(radius, quad_segs=8))
    elif 'bbox' in raw:
        w, s, e, n = raw['bbox']
        require(w < e and s < n, 'Invalid bbox')
        poly = box(w, s, e, n)
    else:
        poly = shape(raw['polygon'])
    require(poly.geom_type == 'Polygon' and poly.is_valid and not poly.interiors and 4 <= len(poly.exterior.coords) <= 65, 'Use a simple GeoJSON Polygon without holes, at most 64 vertices')
    w,s,e,n=poly.bounds
    require(5<w<e<12 and 45<s<n<49, 'Area outside Swiss tool extent')
    projected=transform_shape(Transformer.from_crs(4326,2056,always_xy=True).transform,poly)
    require(2 <= projected.area <= 200000 and all(v<=650 for v in (projected.bounds[2]-projected.bounds[0],projected.bounds[3]-projected.bounds[1])), 'Area exceeds single-package budget; split region')
    return poly


def allowed_asset(url, dataset):
    registry.validate_url(url)
    u=urlsplit(url)
    require(u.netloc=='data.geo.admin.ch' and not u.query and unquote(u.path).startswith('/'+dataset+'/') and '..' not in PurePosixPath(unquote(u.path)).parts and '\\' not in unquote(u.path), 'Untrusted official asset URL')
    return url


def discover(recipe, get=fetch):
    """Read catalogue metadata only. No licence assertion, edition or anchor needed."""
    poly=area(recipe); config=registry.load(); selected={}; items_seen=0
    require(1<=len(recipe['datasets'])<=5, 'Select up to five download datasets')
    keys=set()
    for spec in recipe['datasets']:
        key=spec['key']; require(key in ALLOWED and key not in keys,'Unsupported or duplicate bulk dataset'); keys.add(key)
        descriptor=config['datasets'][key]; dataset=descriptor['datasetId']
        pattern=re.compile(spec.get('assetPattern',r'.*')); item_pattern=re.compile(spec.get('itemPattern',r'.*')); period=spec.get('datetime')
        params={'bbox':','.join(map(str,poly.bounds)),'limit':32}
        if period is not None:
            require(isinstance(period,str) and 0<len(period)<=100,'Invalid date or date interval');params['datetime']=period
        first=descriptor['services']['stac']+'/items?'+urlencode(params)
        url=first; seen=set(); count=0
        while url:
            require(url not in seen and len(seen)<MAX_PAGES,'Incomplete discovery: page limit or pagination loop')
            seen.add(url); doc=json.loads(get(url)); require(doc.get('type')=='FeatureCollection' and isinstance(doc.get('features'),list),'Invalid STAC response')
            for item in doc['features']:
                items_seen+=1; require(items_seen<=512 and item.get('collection')==dataset and isinstance(item.get('id'),str),'Invalid or excessive STAC items')
                if not item_pattern.fullmatch(item['id']): continue
                geom=shape(item['geometry']) if item.get('geometry') else box(*item['bbox'])
                require(geom.is_valid,'Invalid STAC footprint')
                if not geom.intersects(poly): continue
                for name,a in item['assets'].items():
                    if not pattern.fullmatch(name): continue
                    href=allowed_asset(a['href'],dataset); count+=1
                    row={'key':key,'dataset':dataset,'item':item['id'],'asset':name,'href':href,'properties':item.get('properties',{}),'bbox':list(geom.bounds),'mediaType':a.get('type'),'size':a.get('file:size'),'checksum':a.get('file:checksum')}
                    if href in selected: require(selected[href]==row,'Conflicting duplicate asset metadata')
                    selected[href]=row
                    require(len(selected)<=MAX_ASSETS,'Asset count limit; narrow itemPattern/assetPattern or date range')
            url=next_page(doc.get('links'),first)
        require(count>0,f'No matching assets: {dataset}')
    return {'schemaVersion':2,'area':recipe['area'],'discoveredUtc':datetime.now(timezone.utc).isoformat(),'assets':sorted(selected.values(),key=lambda r:r['href'])}


def reviewed_assets(plan, review):
    """Explicit URL allowlist; discovery never confers download permission."""
    require(plan.get('schemaVersion')==2 and 0<len(plan['assets'])<=MAX_ASSETS,'Invalid discovery plan')
    require(isinstance(review,dict) and review.get('schemaVersion')==1,'Acquisition requires --review with explicit asset selection')
    require(review.get('area')==plan['area'],'Review area differs from discovery plan')
    urls=review.get('selectedAssets'); require(isinstance(urls,list) and 0<len(urls)<=MAX_ASSETS and all(isinstance(u,str) for u in urls) and len(set(urls))==len(urls),'Select unique exact asset URLs')
    candidates={r['href']:r for r in plan['assets']}; require(len(candidates)==len(plan['assets']) and set(urls)<=candidates.keys(),'Selected asset absent or ambiguous in discovery plan')
    descriptors=registry.load()['datasets']; rows=[]; items=set()
    for url in urls:
        row=candidates[url];key=row['key'];require(key in ALLOWED and descriptors[key]['datasetId']==row['dataset'],'Dataset identity mismatch')
        identity=(key,row['item']);require(identity not in items,'Select one format/resolution per item');items.add(identity)
        spec=review.get('datasets',{}).get(key,{});acquisition_rights(spec)
        rows.append({**row,'rights':{k:spec[k] for k in ('author','license','attribution','licenseUrl','licenseReviewedOn','downloadAllowed')}})
    return rows


def download(plan, dest, opener=None, review=None):
    version=plan.get('schemaVersion')
    if version==2:
        assets=reviewed_assets(plan,review)
    else:
        # Older plans already required reviewed redistribution permission.
        require(version==1 and 0<len(plan['assets'])<=MAX_ASSETS,'Invalid acquisition plan');assets=plan['assets']
        for row in assets: rights(row['rights'])
    opener=opener or build_opener(NoRedirect()); dest.mkdir(parents=True,exist_ok=True)
    valid={registry.load()['datasets'][k]['datasetId'] for k in ALLOWED}; total=0; rows=[]; seen=set()
    for row in assets:
        dataset=row['dataset']; require(dataset in valid,'Unsupported bulk dataset'); url=allowed_asset(row['href'],dataset)
        require(url not in seen,'Duplicate plan URL'); seen.add(url)
        size=row['size']; require(size is None or type(size) is int and 0<size<=MAX_FILE,'Asset size exceeds limit')
        name=hashlib.sha256(url.encode()).hexdigest()[:24]+'-'+Path(unquote(urlsplit(url).path)).name
        require(re.fullmatch(r'[A-Za-z0-9_.-]{1,240}',name),'Unsafe cache file name')
        path=dest/name; part=dest/(name+'.part'); meta=dest/(name+'.resume.json'); record=dest/(name+'.verified.json')
        require(not any(p.is_symlink() for p in (path,part,meta,record)),'Cache paths must not be links')
        if path.exists():
            old=read_json(record); require(0<path.stat().st_size<=MAX_FILE and total+path.stat().st_size<=MAX_TOTAL and old['href']==url and old['sha256']==sha(path) and old['bytes']==path.stat().st_size,'Existing download not verified; remove explicitly')
        else:
            offset=part.stat().st_size if part.exists() else 0
            state=read_json(meta) if offset and meta.exists() else {}
            if not (state.get('href')==url and isinstance(state.get('etag'),str) and re.fullmatch(r'"[^"\r\n]+"',state['etag'])):
                offset=0
            require(offset<=MAX_FILE and total+offset<=MAX_TOTAL,'Partial file exceeds budget')
            headers={'Accept-Encoding':'identity','User-Agent':'FPVManager regional developer downloader'}
            if offset: headers.update({'Range':f'bytes={offset}-','If-Range':state['etag']})
            with opener.open(Request(url,headers=headers),timeout=30) as response:
                require(response.headers.get('Content-Encoding','identity')=='identity','Unsupported content encoding')
                etag=response.headers.get('ETag'); status=response.status
                if status==206:
                    m=re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)',response.headers.get('Content-Range',''))
                    require(offset and m and int(m[1])==offset and int(m[2])+1==int(m[3]) and etag==state['etag'],'Invalid resume response')
                    length=int(m[3])
                else:
                    require(status==200,'Unexpected download response'); offset=0
                    length=int(response.headers.get('Content-Length','0'))
                require(0<length<=MAX_FILE and total+length<=MAX_TOTAL and (size is None or length==size),'Response length exceeds budget or differs from STAC')
                # Record strong ETag before streaming; an interrupted transfer can resume on next invocation.
                meta.write_text(json.dumps({'href':url,'etag':etag}),encoding='utf-8')
                with part.open('ab' if offset else 'wb') as f:
                    received=offset; deadline=time.monotonic()+900
                    while chunk:=response.read(MIB):
                        require(time.monotonic()<=deadline,'Download time budget exceeded; rerun to resume')
                        received+=len(chunk); require(received<=length,'Download exceeds declared length'); f.write(chunk)
                require(received==length,'Interrupted download; rerun to resume')
            checksum=sha(part); expected=row.get('checksum')
            if expected is not None:
                if not (isinstance(expected,str) and re.fullmatch(r'1220[0-9a-fA-F]{64}',expected) and expected[4:].lower()==checksum):
                    part.unlink(); meta.unlink(missing_ok=True); raise ValueError('Unsupported or mismatched source multihash')
            old={'href':url,'sha256':checksum,'bytes':length,'acquiredUtc':datetime.now(timezone.utc).isoformat()}
            # Publish exclusively, preserving local files.
            import os
            os.link(part,path); write_json(record,old); part.unlink(); meta.unlink()
        require(old['bytes']<=MAX_FILE and total+old['bytes']<=MAX_TOTAL and (size is None or old['bytes']==size),'Cached asset exceeds budget or differs from STAC')
        if row.get('checksum') is not None: require(row['checksum'].lower()=='1220'+old['sha256'],'Cached asset differs from STAC checksum')
        total+=old['bytes']; rows.append({**row,**old,'path':str(path.resolve())})
    return {'schemaVersion':version,'sources':rows,'totalBytes':total,**({'area':plan['area']} if version==2 else {})}


def extract_gdb(path, folder):
    """Extract only a single OpenFileGDB directory from a trusted official ZIP."""
    with zipfile.ZipFile(path) as z:
        infos=z.infolist(); require(len(infos)<=2048 and sum(i.file_size for i in infos)<=MAX_FILE,'GDB archive exceeds bounds')
        roots=set(); seen=set()
        for i in infos:
            p=PurePosixPath(i.filename); require(not p.is_absolute() and '..' not in p.parts and '\\' not in i.filename and ':' not in i.filename and not (i.external_attr>>16 & 0o170000)==0o120000,'Unsafe GDB archive path')
            require(i.filename.casefold() not in seen,'Duplicate archive member'); seen.add(i.filename.casefold())
            if i.is_dir(): continue
            indexes=[j for j,v in enumerate(p.parts) if v.lower().endswith('.gdb')]
            if not indexes: continue
            j=indexes[0]; require(len(p.parts)==j+2 and all(re.fullmatch(r'[A-Za-z0-9_.-]+',v) and not v.endswith('.') for v in p.parts[j:]),'Unexpected or unsafe GDB member path'); roots.add('/'.join(p.parts[:j+1])); require(len(roots)==1,'Multiple GDBs in archive')
            target=folder.joinpath(*p.parts[j:]); target.parent.mkdir(parents=True,exist_ok=True)
            with z.open(i) as src,target.open('xb') as out: shutil.copyfileobj(src,out,MIB)
        require(len(roots)==1,'No OpenFileGDB directory'); return folder/PurePosixPath(next(iter(roots))).name


class CanonicalFrame(convert.Frame):
    def __init__(self, anchor):
        super().__init__(anchor)
        lon,lat=np.radians(self.anchor[:2]); s,c=np.sin(lon),np.cos(lon); sp,cp=np.sin(lat),np.cos(lat)
        self.axes=np.array([[-s,c,0],[-sp*c,-sp*s,cp],[cp*c,cp*s,sp]])


def prism(poly, low, high):
    require(poly.is_valid and poly.area>0.1,'Invalid building footprint')
    triangles=[]
    for t in shapely.constrained_delaunay_triangles(poly).geoms:
        pts=list(t.exterior.coords)[:3]
        for z in (low,high): triangles.append([(x,y,z) for x,y in pts])
    for ring in [poly.exterior,*poly.interiors]:
        for a,b in zip(ring.coords,list(ring.coords)[1:]):
            triangles.extend([[(a[0],a[1],low),(b[0],b[1],low),(b[0],b[1],high)],[(a[0],a[1],low),(b[0],b[1],high),(a[0],a[1],high)]])
    v=np.asarray(triangles).reshape(-1,3); return convert.Mesh(v,np.arange(len(v)).reshape(-1,3))


def surface_mesh(rings, frame, spec, diagnostics=None):
    """Preserve source triangle winding and vertices, including small faces.

    Solid multipatches often arrive as closed triangular PolygonZ rings.
    Only zero-area triangles and tiny faces collapsed by the existing binary
    millimetre lattice may be omitted, with explicit diagnostics. Larger
    collapsed faces, invalid polygons and nonplanar n-gons still fail.
    """
    stats=diagnostics if diagnostics is not None else {}
    require(bool(rings) and all(len(r)>=4 and len(r)<=4096 and all(len(p)==3 for p in r) and tuple(r[0])==tuple(r[-1]) for r in rings),'Expected closed 3D surfaces')
    rs=[frame.convert(r[:-1],spec) for r in rings]
    def emit(triangles):
        v=np.asarray(triangles,dtype=float).reshape(-1,3,3)
        require(len(v)>0 and np.isfinite(v).all(),'Empty or nonfinite face triangulation')
        areas=np.linalg.norm(np.cross(v[:,1]-v[:,0],v[:,2]-v[:,0]),axis=1)*.5
        quantized=(np.rint(v*1024)/1024).astype('<f4').astype(float)
        cross=np.cross(quantized[:,1]-quantized[:,0],quantized[:,2]-quantized[:,0])
        keep=(areas>1e-12)&(np.sum(cross**2,axis=1)>=1e-20)
        stats['minTriangleAreaM2']=float(areas.min())
        stats['collapsedTriangles']=int((~keep).sum())
        stats['collapsedAreaM2']=float(areas[~keep].sum())
        require(not np.any(areas[~keep]>.0001),'Nontrivial face collapses at mesh precision')
        if not np.any(keep): return None
        v=v[keep].reshape(-1,3)
        return convert.Mesh(v,np.arange(len(v)).reshape(-1,3))
    if len(rs)==1 and len(rs[0])==3:
        stats['kind']='source-triangle'
        return emit(rs[0])
    # Remove exact consecutive duplicate source coordinates only; no snapping,
    # buffering, hole filling or self-intersection repair of general polygons.
    cleaned=[]
    for ring in rs:
        keep=np.r_[True,np.any(ring[1:]!=ring[:-1],axis=1)]
        ring=ring[keep]
        if len(ring)>1 and np.array_equal(ring[0],ring[-1]): ring=ring[:-1]
        require(len(ring)>=3,'Degenerate non-triangular ring')
        cleaned.append(ring)
    rs=cleaned; origin=rs[0][0]
    _,singular,vt=np.linalg.svd(rs[0]-origin,full_matrices=False)
    require(singular[1]>1e-12,'Collinear non-triangular face')
    axes=vt[:2]; normal=np.cross(*axes)
    stats['kind']='projected-polygon'
    require(max(np.max(np.abs((r-origin)@normal)) for r in rs)<=.1,'Nonplanar source surface')
    flat=[(r-origin)@axes.T for r in rs]; p=Polygon(flat[0],flat[1:]); stats['projectedAreaM2']=float(p.area)
    require(p.is_valid and p.area>0,'Invalid 3D face: '+shapely.is_valid_reason(p))
    lookup={}
    for ring,xyz in zip(flat,rs):
        for uv,vertex in zip(ring,xyz):
            key=tuple(uv)
            require(key not in lookup or np.linalg.norm(lookup[key]-vertex)<1e-6,'Ambiguous projected face vertex')
            lookup[key]=vertex
    ccw=p.exterior.is_ccw
    triangles=[]
    for triangle in shapely.constrained_delaunay_triangles(p).geoms:
        points=list(triangle.exterior.coords)[:3]
        require(all(tuple(uv) in lookup for uv in points),'Unexpected interpolated triangulation vertex')
        if triangle.exterior.is_ccw!=ccw: points.reverse()
        triangles.extend(lookup[tuple(uv)] for uv in points)
    return emit(triangles)


def solid_mesh(polygons, frame, spec, ident, report, *, allow_empty=False):
    meshes=[]
    for index,rings in enumerate(polygons):
        stats={}
        try:
            mesh=surface_mesh(rings,frame,spec,stats)
        except (ValueError,shapely.errors.GEOSException,np.linalg.LinAlgError) as error:
            report['failure']={'buildingId':ident,'faceIndex':index,'error':str(error),
                'ringLengths':[len(r) for r in rings], 'sourceCoordinatesSample':[[list(p) for p in r[:16]] for r in rings[:4]], **stats}
            raise ValueError(f'Building {ident}, face {index}: {error}') from error
        report['facesProcessed']+=1
        report['sourceTriangles']+=stats.get('kind')=='source-triangle'
        report['collapsedTriangles']+=stats['collapsedTriangles']
        report['collapsedAreaM2']+=stats['collapsedAreaM2']
        if stats['collapsedTriangles'] and len(report['collapseSamples'])<64:
            report['collapseSamples'].append({'buildingId':ident,'faceIndex':index,**stats})
        if mesh is not None: meshes.append(mesh)
        else: report['emptyFaces']+=1
    if not meshes and allow_empty:
        return None  # Only optional visual roof solids may be entirely empty.
    require(meshes,f'Building {ident}: no nondegenerate faces remain')
    return convert.merge(meshes)


def surface_report():
    return dict(facesProcessed=0,sourceTriangles=0,collapsedTriangles=0,
                collapsedAreaM2=0.,emptyFaces=0,collapseSamples=[])


def source_path(spec, base):
    rights(spec); path=(base/spec['path']).resolve(); require(path.is_file() and path.stat().st_size<=MAX_FILE and sha(path)==spec['sha256'],'Source missing, excessive or SHA-256 mismatch'); return path


def vector_features(path, spec, bounds, scratch):
    if path.suffix.lower()=='.zip': path=extract_gdb(path,scratch)
    import fiona
    with fiona.open(path,layer=spec.get('layer')) as ds:
        require(ds.crs and CRS.from_user_input(ds.crs_wkt or ds.crs).to_2d().equals(CRS(spec['crs']).to_2d(),ignore_axis_order=True),'Vector CRS mismatch')
        if CRS.from_user_input(ds.crs_wkt or ds.crs).is_compound: require(CRS.from_user_input(ds.crs_wkt or ds.crs).equals(CRS(spec['crs']),ignore_axis_order=True),'Vector vertical CRS mismatch')
        for i,f in enumerate(ds.filter(bbox=bounds)):
            require(i<20000,'Too many source features'); yield f


def write_obj(path, meshes):
    with path.open('x',encoding='ascii') as f:
        offset=1
        for m in meshes:
            for v in m.v: f.write('v %.9f %.9f %.9f\n'%tuple(v))
            for row in m.f: f.write('f %d %d %d\n'%tuple(int(i)+offset for i in row))
            offset+=len(m.v)


def clip_rasters(specs, base, aoi, dest):
    """Clip/mosaic compatible, pinned GeoTIFFs. No implicit reprojection or terrain replacement."""
    import rasterio
    from rasterio.merge import merge
    from rasterio.enums import Resampling
    from rasterio.features import geometry_mask
    from contextlib import ExitStack
    results={}
    for kind in ('terrain','orthophoto'):
        group=[s for s in specs if s['kind']==kind]
        if not group: continue
        require(len(group)<=16,'Too many raster tiles')
        with ExitStack() as stack:
            datasets=[stack.enter_context(rasterio.open(source_path(s,base))) for s in group]
            ds=datasets[0]; require(ds.crs is not None and not ds.transform.b and not ds.transform.d,'Raster needs a north-up CRS')
            require(all(d.crs==ds.crs and d.count==ds.count and d.dtypes==ds.dtypes and d.res==ds.res and d.nodata==ds.nodata and not d.transform.b and not d.transform.d for d in datasets),'Incompatible raster tiles')
            require(all(CRS.from_user_input(d.crs).to_2d().equals(CRS(s['crs']).to_2d(),ignore_axis_order=True) for d,s in zip(datasets,group)),'Raster CRS mismatch')
            if kind=='terrain':
                require(ds.count==1 and all(s.get('vertical') in ('ellipsoidal','compound') for s in group),'DEM needs one band and explicit height reference')
                require(all(s['vertical']==group[0]['vertical'] and s['crs']==group[0]['crs'] for s in group),'Inconsistent DEM height references')
            else: require(ds.count in (3,4) and all(t=='uint8' for t in ds.dtypes),'Orthophoto must be RGB(A) byte data')
            geom=transform_shape(Transformer.from_crs(4326,ds.crs,always_xy=True).transform,aoi)
            res=float(group[0].get('resolutionM',max(ds.res)))
            require(all(float(s.get('resolutionM',max(ds.res)))==res for s in group),'Inconsistent raster output resolution')
            require(ds.crs.is_projected and 0<res<=100 and res>=max(ds.res)-1e-9,'Use projected metre raster and no upsampling')
            w,s,e,n=geom.bounds; require(math.ceil((e-w)/res)*math.ceil((n-s)/res)<=4_000_000,'Raster clip exceeds 4 million pixels; choose coarser resolution')
            # A distinct working nodata value preserves valid black/zero samples.
            values,transform=merge(datasets,bounds=geom.bounds,res=res,dtype='float64',nodata=float('nan'),masked=True,method='first',mem_limit=32,resampling=Resampling.average if kind=='orthophoto' else Resampling.nearest)
            outside=geometry_mask([mapping(geom)],out_shape=values.shape[1:],transform=transform,invert=False)
            valid=~np.ma.getmaskarray(values).any(axis=0)&np.isfinite(values.data).all(axis=0)&~outside
            if kind=='orthophoto' and ds.count==4:valid &= values.data[3]>0
            require(valid.any(),'No valid raster pixels in AOI')
            path=dest/(kind+'.tif')
            profile=dict(driver='GTiff',width=values.shape[2],height=values.shape[1],count=values.shape[0],dtype=ds.dtypes[0],crs=ds.crs,transform=transform,compress='deflate',nodata=ds.nodata)
            # Internal mask avoids dropping no-data in black RGB pixels.
            with rasterio.Env(GDAL_TIFF_INTERNAL_MASK=True):
                with rasterio.open(path,'w',**profile) as dst:
                    dst.write(np.where(valid[None,:,:],values.data,ds.nodata if ds.nodata is not None else 0).astype(ds.dtypes[0]));dst.write_mask(valid.astype('uint8')*255)
            results[kind]={'path':path.name,'sha256':sha(path),'validPixels':int(valid.sum()),'pixels':int(valid.size),'resolutionM':res,'sources':group}
    require(all(s['kind'] in ('terrain','orthophoto') for s in specs),'Unknown raster role')
    return results


def inspect_layer(ds, layer):
    """Report an unclassified Z layer without enabling it for conversion.

    Fiona 1.10.1 does not map OGR wkbUnknown | wkb25DBit. Scope the
    diagnostic alias to the single schema read in this synchronous CLI.
    Never use the alias in the geometry conversion path.
    """
    from fiona.model import GEOMETRY_TYPES
    issue = None
    code = 0x80000000
    try:
        schema = ds.schema
    except KeyError as error:
        if error.args != (code,) or code in GEOMETRY_TYPES:
            raise
        GEOMETRY_TYPES[code] = 'Unknown'
        try:
            schema = ds.schema
        finally:
            del GEOMETRY_TYPES[code]
        issue = 'OGR unknown geometry with Z flag; source geometry must be qualified before conversion'
    result = {'layer': layer, 'geometry': schema['geometry'],
              'fields': dict(schema['properties']), 'crs': ds.crs_wkt or str(ds.crs),
              'featureCount': len(ds)}
    if issue is not None:
        result.update(geometry='Unknown 3D', geometryTypeCode=code,
                      geometryStatus='unclassified', diagnostic=issue)
    return result


def inspect_sources(acquired):
    """Inspect local verified GDB schemas without selecting layers or inventing heights."""
    import fiona
    require(acquired.get('schemaVersion') in (1,2) and 0<len(acquired['sources'])<=MAX_ASSETS,'Invalid acquisition report')
    results=[]
    for row in acquired['sources']:
        path=Path(row['path']);require(path.is_file() and 0<path.stat().st_size<=MAX_FILE and sha(path)==row['sha256'],'Source missing, excessive or SHA-256 mismatch')
        if not row['asset'].lower().endswith('.gdb.zip'): continue
        with tempfile.TemporaryDirectory() as scratch:
            gdb=extract_gdb(path,Path(scratch));layers=fiona.listlayers(gdb);require(len(layers)<=128,'Excessive GDB layers')
            report=[]
            for layer in layers:
                with fiona.open(gdb,layer=layer) as ds:
                    report.append(inspect_layer(ds, layer))
            results.append({'item':row['item'],'asset':row['asset'],'sha256':row['sha256'],'layers':report})
    return {'schemaVersion':1,'sources':results}


def make_recipe(config, acquired):
    """Lock only acquired files to explicit local conversion and rights parameters."""
    version=acquired.get('schemaVersion');require(version in (1,2) and 0<len(acquired['sources'])<=MAX_ASSETS,'Invalid acquisition report')
    if version==2: require(config['area']==acquired['area'],'Recipe area differs from acquisition')
    out={k:v for k,v in config.items() if k not in ('datasets','adapters','editions','redistributionAllowed')};out['buildings']=[];out['rasters']=[]
    for row in acquired['sources']:
        if version==2:
            acquisition_rights(row['rights']);key=row['key'];require(key in ALLOWED and registry.load()['datasets'][key]['datasetId']==row['dataset'],'Dataset identity mismatch')
            allowed_asset(row['href'],row['dataset'])
            edition=config.get('editions',{}).get(row['item']);require(reviewed_text(edition),'Pin actual edition for item: '+row['item'])
            permission=config.get('redistributionAllowed',{}).get(key);require(type(permission) is bool,'Explicit redistribution decision required for '+key)
            path=Path(row['path']);require(path.is_file() and 0<path.stat().st_size<=MAX_FILE and sha(path)==row['sha256'],'Acquired source missing, excessive or SHA-256 mismatch')
            provenance={**row['rights'],'edition':edition,'redistributionAllowed':permission}
        else:
            rights(row['rights']);key=row['rights']['key'];provenance=row['rights']
        adapter=config['adapters'].get(key); require(isinstance(adapter,dict),'Missing explicit source adapter: '+key)
        if version==2:
            require(reviewed_text(adapter.get('crs')),'Explicit source CRS required: '+key)
            CRS(adapter['crs'])
            if key in ('buildingDownload2','buildingDownload3'):
                require(adapter.get('geometryMode') in ('footprint','surfaces') and adapter.get('vertical') in ('ellipsoidal','compound') and reviewed_text(adapter.get('idField')),'Explicit building geometry, ID and height adapter required')
                if row['asset'].endswith('.gdb.zip'): require(reviewed_text(adapter.get('layer')),'Select actual FileGDB layer')
                if adapter['geometryMode']=='footprint': require(all(reviewed_text(adapter.get(k)) for k in ('baseField','roofField')),'Explicit footprint heights required')
        spec={**adapter,**provenance,'path':row['path'],'sha256':row['sha256'],'dataset':row['dataset'],'acquiredUtc':row['acquiredUtc'],'href':row['href'],'asset':row['asset'],'item':row['item']}
        if key in ('buildingDownload2','buildingDownload3'):out['buildings'].append(spec)
        elif key in ('terrainRaster','satelliteRaster'):out['rasters'].append(dict(spec,kind='terrain' if key=='terrainRaster' else 'orthophoto'))
        else:out.setdefault('contextSources',[]).append(spec)
    require(out['buildings'],'At least one qualified building source required')
    return out


def swiss_identity_rules(specs, ids, report):
    """Only complete, imported Building_solid features, never AOI hulls or EGIDs."""
    import re
    from qualify_swiss_reference import ADAPTER, DATASET, GRID_SHA256
    require(all(s.get('dataset') == DATASET and all(s.get(k)==v for k,v in ADAPTER.items())
                and s.get('checkpointMethod')=='official-reframe-comparison'
                and s.get('heightGridSha256')==GRID_SHA256 for s in specs),
            'Identity replacement requires qualified swissBUILDINGS3D Building_solid sources')
    require(not report['collapsedTriangles'] and not report['emptyFaces'],
            'Identity replacement requires complete noncollapsed building surfaces')
    normalized=[]
    for raw in ids:
        ident=raw.strip().removeprefix('{').removesuffix('}').upper()
        require(re.fullmatch(r'[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}',ident), 'Invalid building UUID')
        normalized.append(ident)
    require(0<len(normalized)<=1024 and len(set(normalized))==len(normalized),'Duplicate or excessive normalized building UUIDs')
    return sorted(normalized)


def build(recipe, base, output, diagnostics=None):
    """Generate canonical v2 package, RF sidecar and checksum-bound report offline."""
    network.set_network_enabled(False)
    face_report=diagnostics if diagnostics is not None else surface_report()
    aoi=area(recipe); anchor=recipe.get('anchor'); require(isinstance(anchor,list) and len(anchor)==3 and all(type(v) in (int,float) and math.isfinite(v) for v in anchor),'Build requires explicit WGS84 ellipsoid anchor [lon,lat,heightM]'); frame=CanonicalFrame(anchor)
    require(aoi.covers(Point(*anchor[:2])),'Anchor must lie in AOI')
    enu_aoi=frame.from_geo([(x,y,anchor[2]) for x,y in aoi.exterior.coords[:-1]])[:,:2]
    require(np.linalg.norm(enu_aoi,axis=1).max()<950 and Polygon(enu_aoi).area>=1.1 and min(np.linalg.norm(enu_aoi-np.roll(enu_aoi,1,axis=0),axis=1))>.11,'AOI exceeds survey polygon limits')
    require(1<=len(recipe['buildings'])<=16,'Select 1–16 qualified building sources')
    require(not output.exists(),'Output directory already exists'); output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage=Path(tmp); data=stage/'result';data.mkdir(); meshes=[]; ground_heights=[]; proxies=[]; lod=[]; footprints=[]; exact_masks=[]; ids={}; sources=[]; coverage=recipe.get('coverageConfirmed') is True; count=0; triangle_count=0
        raster_specs=recipe.get('rasters',[]); require(len(raster_specs)<=32,'Raster source limit'); rasters=clip_rasters(raster_specs,base,aoi,data)
        for spec in recipe.get('contextSources',[]): source_path(spec,base)
        for i,spec in enumerate(recipe['buildings']):
            path=source_path(spec,base); sources.append(spec); crs=CRS(spec['crs']).to_2d(); forward=Transformer.from_crs(4326,crs,always_xy=True); region=transform_shape(forward.transform,aoi)
            require(spec['vertical'] in ('ellipsoidal','compound'),'Explicit WGS84 ellipsoid or compound source heights required')
            if spec['vertical']=='compound':
                # Independent reference calculations validate conversion, not surveyed geometry.
                controls=spec.get('checkpoints',[]); require(3<=len(controls)<=64,'Compound CRS needs 3–64 independent reference checkpoints')
                xyz=np.asarray([c['source'] for c in controls],dtype=float)
                require(xyz.shape==(len(controls),3) and np.isfinite(xyz).all() and np.linalg.matrix_rank(xyz[:,:2]-xyz[:,:2].mean(0))>=2,'Compound checkpoints must be finite and horizontally noncollinear')
                if spec.get('checkpointMethod')=='official-reframe-comparison':
                    from qualify_swiss_reference import GRID, GRID_SHA256
                    grid=Path(datadir.get_user_data_dir())/GRID
                    require(spec['crs']=='EPSG:2056+5728' and spec.get('heightGridSha256')==GRID_SHA256 and grid.is_file() and sha(grid)==GRID_SHA256,'Qualified LN02 grid missing or modified')
                expected=frame.from_geo([c['wgs84'] for c in controls]); actual=frame.convert(xyz,spec)
                require(float(np.max(np.linalg.norm(expected-actual,axis=1)))<=float(spec.get('checkpointToleranceM',.5))<=1,'Compound CRS checkpoint tolerance exceeded')
            for f in vector_features(path,spec,region.bounds,stage/f'gdb-{i}'):
                geom=f['geometry']; require(geom is not None,'Missing building geometry'); props=f['properties']; ident=str(props[spec['idField']]); require(ident and ident!='None','Missing stable building ID')
                mode=spec['geometryMode']; require(mode in ('footprint','surfaces'),'Unsupported geometry mode')
                if mode=='footprint':
                    poly=shape(geom)
                    if poly.geom_type=='MultiPolygon' and len(poly.geoms)==1: poly=poly.geoms[0]
                    require(poly.geom_type=='Polygon' and not poly.has_z and poly.is_valid,'Expected single 2D footprint polygon')
                    if not region.intersects(poly): continue
                    lo=float(props[spec['baseField']]); hi=float(props[spec['roofField']]); require(math.isfinite(lo) and math.isfinite(hi) and 0<hi-lo<=1000,'Invalid verified building heights')
                    # Transform every source vertex at its actual base and roof height.
                    rings=[poly.exterior,*poly.interiors]; bottom=[frame.convert([(x,y,lo) for x,y in r.coords[:-1]],spec) for r in rings]; top=[frame.convert([(x,y,hi) for x,y in r.coords[:-1]],spec) for r in rings]
                    local=Polygon(bottom[0][:,:2],[r[:,:2] for r in bottom[1:]]); low=min(float(r[:,2].min()) for r in bottom); high=max(float(r[:,2].max()) for r in top); detailed=prism(local,low,high)
                else:
                    require(geom.type in ('Polygon','MultiPolygon'),'Unsupported FileGDB surface type; preprocess multipatches to PolygonZ faces')
                    polygons=[geom.coordinates] if geom.type=='Polygon' else geom.coordinates
                    require(0<len(polygons)<=2048,'Surface count exceeds budget')
                    raw=[p for rings in polygons for ring in rings for p in ring]; require(len(raw)<=100000,'Building vertex limit')
                    outline=MultiPoint([(p[0],p[1]) for p in raw]).convex_hull
                    if not region.intersects(outline): continue
                    detailed=solid_mesh(polygons,frame,spec,ident,face_report)
                    local=MultiPoint(detailed.v[:,:2]).convex_hull; low=float(detailed.v[:,2].min()); high=float(detailed.v[:,2].max())
                require(local.geom_type=='Polygon' and high>low and high-low<=1000,'Building envelope invalid')
                hull=local.convex_hull; hull=hull if len(hull.exterior.coords)<=9 else box(*hull.bounds)
                hull=shapely.orient_polygons(hull,exterior_cw=False); ring=[[float(x),float(y)] for x,y in list(hull.exterior.coords)[:-1]]
                require(len(ring)<=8 and all(np.linalg.norm(p)<950 for p in ring) and all(-5000<=v<=5000 for v in (low,high)),'Building exceeds local coverage; split area or use nearer anchor')
                # A conservative rectangle avoids nearly collinear hull vertices
                # rejected by the runtime. Never shrink the source envelope.
                def strict_convex(points):
                    return all((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])>1e-6 for j,a in enumerate(points) for b in [points[(j+1)%len(points)]] for k,c in enumerate(points) if k not in (j,(j+1)%len(points)))
                if not strict_convex(ring):
                    hull=shapely.orient_polygons(box(*hull.bounds),exterior_cw=False)
                    ring=[[float(x),float(y)] for x,y in list(hull.exterior.coords)[:-1]]
                require(strict_convex(ring) and all(np.linalg.norm(p)<950 for p in ring),'Degenerate or excessive RF footprint')
                digest=hashlib.sha256(detailed.v.tobytes()+detailed.f.tobytes()).hexdigest()
                if ident in ids:
                    require(ids[ident]==digest,'Conflicting building ID across tiles; resolve editions/parts');continue
                ids[ident]=digest; count+=1; triangle_count+=len(detailed.f); require(count<=1024 and triangle_count<=250000,'Building/triangle limit for one regional package exceeded')
                ground=None
                if mode=='footprint':ground=low
                elif recipe.get('buildingAppearance')=='textured' and isinstance(props.get('GELAENDEPUNKT'),(int,float)):
                    g=float(props['GELAENDEPUNKT']); center=outline.representative_point()
                    if math.isfinite(g):ground=float(frame.convert([(center.x,center.y,g)],spec)[0,2])
                ground_heights.append(ground)
                meshes.append(detailed); lod.append(prism(hull,low,high)); footprints.append(hull)
                exact_masks.append(mode=='footprint' and not local.interiors and local.equals(hull))
                proxies.append({'id':ident,'footprint':ring,'baseM':low,'roofM':high,'material':'unknown'})
        require(meshes,'No qualified buildings in selected area')
        if face_report['collapsedTriangles']:
            coverage=False  # do not certify coverage or replacement after cleanup
        identity_ids=swiss_identity_rules(sources,ids,face_report) if recipe.get('identityBuildingReplacement') is True else []
        if identity_ids: require(recipe.get('producerMethod','official-geodata')=='official-geodata','Identity replacement requires official-geodata provenance')
        # AOI coverage is only asserted by the operator. Include full intersecting
        # buildings (no cut-open walls); RF extent contains all resulting proxies.
        aoi_enu=frame.from_geo([(x,y,anchor[2]) for x,y in aoi.exterior.coords[:-1]])[:,:2]
        all_xy=np.vstack([aoi_enu,*[np.asarray(p['footprint']) for p in proxies]])
        bounds=[float(x) for x in [*all_xy.min(0),*all_xy.max(0)]]
        # Rectangular RF coverage cannot certify arbitrary AOI polygon or expanded bounds.
        if 'rfCoverageEnu' in recipe:
            bounds=list(recipe['rfCoverageEnu']); require(len(bounds)==4 and bounds[0]<bounds[2] and bounds[1]<bounds[3] and all(math.isfinite(v) and abs(v)<=5000 for v in bounds),'Invalid RF coverage rectangle')
            require(all(box(*bounds).covers(p) for p in footprints),'RF rectangle must contain all generated proxies')
        coverage_rf=coverage and Polygon(aoi_enu).covers(box(*bounds))
        rf_attribution=' | '.join(dict.fromkeys(f"{s['attribution']} ({s['edition']}); {s['licenseUrl']}" for s in sources))
        rf_licence=' | '.join(dict.fromkeys(s['license'] for s in sources))
        credited=sources+[s for s in raster_specs if s['kind']=='orthophoto' and (recipe.get('orthophotoRoofColors') is True or recipe.get('orthophotoRoofTextures') is True or recipe.get('orthophotoGroundLayer') is True)]
        attribution=' | '.join(dict.fromkeys(f"{s['attribution']} ({s['edition']}); {s['licenseUrl']}" for s in credited))
        licence=' | '.join(dict.fromkeys(s['license'] for s in credited)); author=' | '.join(dict.fromkeys(s['author'] for s in credited))
        local_spec=dict(type='mesh',crs='LOCAL_ENU',vertical='local',alreadyAligned=True,allowUntextured=True,author=author,license=licence,attribution=attribution,redistributionAllowed=True)
        # Group deterministic colours, not a separate draw per building. Orthophoto
        # samples are roof-colour estimates, never RF material classification.
        palette=[(.70,.67,.61),(.78,.73,.64),(.61,.62,.60),(.68,.57,.48)]
        groups={}
        if recipe.get('orthophotoRoofColors') is True:
            require('orthophoto' in rasters,'Roof colours require clipped orthophoto')
            import rasterio
            with rasterio.open(data/'orthophoto.tif') as ds:
                t=Transformer.from_crs(4326,ds.crs,always_xy=True)
                for i,p in enumerate(footprints):
                    c=p.representative_point();g=frame.to_geo.transform(*(np.array([c.x,c.y,0])@frame.axes+frame.origin),errcheck=True);xy=t.transform(*g[:2]);sample=next(ds.sample([xy],indexes=[1,2,3],masked=True));
                    color=tuple(round(float(v)/255*7)/7 for v in sample) if not np.ma.getmaskarray(sample).any() else palette[int(hashlib.sha256(proxies[i]['id'].encode()).hexdigest()[:8],16)%len(palette)]
                    groups.setdefault(color,[]).append(i)
        else:
            for i,b in enumerate(proxies):groups.setdefault(palette[int(hashlib.sha256(b['id'].encode()).hexdigest()[:8],16)%len(palette)],[]).append(i)
        require(len(groups)<=128,'Too many colour groups; disable orthophoto colours or split region')
        # Render-only surface materials. The absolute geometry and RF/collision
        # are kept separate. Classification uses inclination, not assumed real
        # construction materials or source semantics. Lower horizontal faces
        # receive the facade colour; winding is preserved.
        appearance=recipe.get('buildingAppearance','lit')
        require(appearance in ('lit','legacy','textured'),'Unknown regional building appearance')
        visual=[];low_visual=[];prepared_visual=None;appearance_stats={};roof_detail_stats={'objects':0,'triangles':0,'unmatched':0,'duplicateTriangles':0,
            'collapsedTriangles':0,'collapsedAreaM2':0.,'emptyFaces':0,
            'objectsWithCollapsedTriangles':0,'skippedEmptyObjects':0,'collapseSamples':[]}
        if recipe.get('orthophotoRoofTextures') is True:
            require(appearance=='textured' and 'orthophoto' in rasters,'Roof textures require textured appearance and qualified orthophoto')
        if appearance=='legacy':
            for i,(color,indexes) in enumerate(sorted(groups.items())):
                name=f'visual-{i}.obj';write_obj(stage/name,[meshes[j] for j in indexes]);visual.append(dict(local_spec,path=name,baseColor=list(color)))
                name=f'low-{i}.obj';write_obj(stage/name,[lod[j] for j in indexes]);low_visual.append(dict(local_spec,path=name,baseColor=list(color)))
        elif appearance=='textured':
            visual_meshes=list(meshes); visual_ids=[p['id'] for p in proxies]; roof_only=[False]*len(meshes); visual_ground=list(ground_heights)
            # Exact vertex-set duplicate faces only; no tolerance-based geometry edits.
            def face_keys(m):return [tuple(sorted(tuple(v) for v in tri)) for tri in m.v[m.f]]
            seen_faces=set(key for m in meshes for key in face_keys(m))
            if recipe.get('roofSolidDetails') is True:
                # Keep optional visual cleanup separate from physical coverage.
                face_report['roofDetailDiagnostics']=roof_detail_stats
                # Only reviewed Swiss 3.0 GDBs; associate roof volumes by building unit.
                require(all(s.get('dataset')=='ch.swisstopo.swissbuildings3d_3_0' and s.get('layer')=='Building_solid' for s in sources),'Roof_solid requires qualified swissBUILDINGS3D 3.0 Building_solid')
                for i,spec in enumerate(sources):
                    path=source_path(spec,base); crs=CRS(spec['crs']).to_2d(); region=transform_shape(Transformer.from_crs(4326,crs,always_xy=True).transform,aoi)
                    units=set()
                    for f in vector_features(path,spec,region.bounds,stage/f'roof-buildings-{i}'):
                        if str(f['properties'][spec['idField']]) in ids:
                            unit=f['properties'].get('GEBAEUDEEINHEIT');
                            if unit:units.add(unit)
                    rs=dict(spec,layer='Roof_solid'); seen=set()
                    for f in vector_features(path,rs,region.bounds,stage/f'roof-solids-{i}'):
                        prop=f['properties']; ident=str(prop.get('UUID')); unit=prop.get('GEBAEUDEEINHEIT')
                        if not unit or unit not in units:
                            roof_detail_stats['unmatched']+=1;continue
                        require(ident not in ('','None') and ident not in seen,'Invalid or duplicate Roof_solid UUID');seen.add(ident)
                        geom=f['geometry'];require(geom is not None and geom.type in ('Polygon','MultiPolygon'),'Unsupported Roof_solid geometry')
                        polygons=[geom.coordinates] if geom.type=='Polygon' else geom.coordinates
                        require(0<len(polygons)<=2048,'Roof_solid surface budget')
                        require(sum(len(ring) for rings in polygons for ring in rings)<=100000,'Roof_solid vertex budget')
                        roof_report=surface_report()
                        try:
                            m=solid_mesh(polygons,frame,spec,ident,roof_report,allow_empty=True)
                        except ValueError as error:
                            roof_detail_stats['failure']={'roofId':ident,'buildingUnit':unit,'sourceIndex':i,
                                'error':str(error),**roof_report.get('failure',{})}
                            raise ValueError(f'Roof_solid {ident} (building unit {unit}): {error}') from error
                        finally:
                            for field in ('collapsedTriangles','collapsedAreaM2','emptyFaces'):
                                roof_detail_stats[field]+=roof_report[field]
                            if roof_report['collapsedTriangles']:
                                roof_detail_stats['objectsWithCollapsedTriangles']+=1
                            remaining=64-len(roof_detail_stats['collapseSamples'])
                            roof_detail_stats['collapseSamples'].extend(
                                dict(sample,roofId=ident,buildingUnit=unit,sourceIndex=i)
                                for sample in roof_report['collapseSamples'][:remaining])
                        if m is None:
                            roof_detail_stats['skippedEmptyObjects']+=1
                            continue
                        keep=[]
                        for k,key in enumerate(face_keys(m)):
                            if key in seen_faces:roof_detail_stats['duplicateTriangles']+=1
                            else:seen_faces.add(key);keep.append(k)
                        if not keep:continue
                        m=convert.Mesh(m.v,m.f[keep])
                        require(np.linalg.norm(m.v[:,:2],axis=1).max()<950 and np.abs(m.v[:,2]).max()<=5000,'Roof_solid outside local bounds')
                        roof_detail_stats['objects']+=1;roof_detail_stats['triangles']+=len(m.f)
                        require(roof_detail_stats['objects']<=2048 and roof_detail_stats['triangles']+triangle_count<=250000,'Roof detail budget exceeded')
                        visual_meshes.append(m);visual_ids.append(ident);roof_only.append(True);visual_ground.append(None)
            models,appearance_stats=regional_appearance.build_visual(visual_meshes,visual_ids,frame,data/'orthophoto.tif' if recipe.get('orthophotoRoofTextures') is True else None,roof_only,visual_ground)
            prepared_visual={'regional-textured':models};visual=[dict(local_spec,preparedVisual='regional-textured')]
            if triangle_count+roof_detail_stats['triangles']<=25000:low_visual=visual
            else:
                # Large regions use the already bounded envelope LOD without texture detail.
                for j,(color,indexes) in enumerate(sorted(groups.items())):
                    name=f'low-{j}.obj';write_obj(stage/name,[lod[k] for k in indexes]);low_visual.append(dict(local_spec,path=name,baseColor=list(color),lighting='flat-pbr'))
        else:
            roof_palette=[(.26,.095,.065),(.33,.14,.09),(.19,.20,.22),(.40,.19,.12)]
            facade_palette=[(.57,.49,.37),(.69,.63,.51),(.46,.47,.44),(.51,.39,.30)]
            def visual_groups(models, prefix):
                batches={}
                for color,indexes in sorted(groups.items()):
                    for j in indexes:
                        model=models[j]; tris=model.v[model.f].astype(float)
                        normal=np.cross(tris[:,1]-tris[:,0],tris[:,2]-tris[:,0]); nz=np.abs(normal[:,2])/np.linalg.norm(normal,axis=1)
                        # Avoid treating the subterranean foundation as a roof.
                        roof=(nz>=.35)&(tris[:,:,2].mean(axis=1)>float(model.v[:,2].min())+.05)
                        k=int(hashlib.sha256(proxies[j]['id'].encode()).hexdigest()[:8],16)%len(roof_palette)
                        for is_roof,mask in ((True,roof),(False,~roof)):
                            if not mask.any():continue
                            shade=(color if recipe.get('orthophotoRoofColors') is True else roof_palette[k]) if is_roof else facade_palette[k]
                            batches.setdefault(tuple(shade),[]).append(convert.Mesh(model.v,model.f[mask]))
                require(len(batches)<=128,'Too many regional surface materials; split area')
                specs=[]
                for i,(shade,parts) in enumerate(sorted(batches.items())):
                    name=f'{prefix}-{i}.obj';write_obj(stage/name,parts)
                    specs.append(dict(local_spec,path=name,baseColor=list(shade),lighting='flat-pbr'))
                return specs
            visual=visual_groups(meshes,'visual')
            # Small reference regions retain surveyed roof shape at every visual
            # LOD. Identical GLB blobs are deduplicated by the existing encoder.
            low_visual=visual if triangle_count<=25000 else visual_groups(lod,'low')
        # Do not replace complete buildings with coarse envelope LODs.
        if identity_ids: low_visual=visual
        write_obj(stage/'buildings.obj',meshes)
        conversion=dict(id=recipe['id'],name=recipe['name'],anchor=anchor,revision=recipe.get('revision',1),description='Regional official-data conversion; simplified visual LOD and RF envelopes are estimates.',source=dict(author=author,license=licence,attribution=attribution),redistributionAllowed=True,visual=visual,lods={'low':low_visual},collision=[[dict(local_spec,path='buildings.obj')]])
        # Avoid automatic replacement. Explicit candidates require complete inventory
        # and fit existing polygon limits. Keep terrain replacement disabled.
        replacement=[]
        if recipe.get('buildingReplacement') is True:
            require(coverage and len(footprints)<=24 and all(p.area<=249000 for p in footprints),'Replacement requires reviewed inventory and at most 24 bounded buildings')
            # Use exact source footprints only for simple convex footprint inputs;
            # hulls of original 3D surfaces are not certified replacement masks.
            require(all(exact_masks) and all(p.area>=1.1 and min(math.dist(a,b) for a,b in zip(p.exterior.coords,list(p.exterior.coords)[1:]))>.11 for p in footprints),'Replacement requires valid exact convex footprints without holes; not surface hulls')
            require(all(aoi.covers(Polygon(frame.to_geographic(np.column_stack([np.asarray(p.exterior.coords),np.zeros(len(p.exterior.coords))]))[:,:2])) for p in footprints),'Replacement footprint extends outside reviewed AOI')
            replacement=[list(map(list,p.exterior.coords[:-1])) for p in footprints]
        ground_bounds=None; ground_stats={}
        if recipe.get('orthophotoGroundLayer') is True:
            require('orthophoto' in rasters,'Ground imagery requires qualified orthophoto')
            carrier,ground_bounds,ground_stats=regional_appearance.build_ground_image(data/'orthophoto.tif',frame)
            if prepared_visual is None:prepared_visual={}
            prepared_visual['regional-orthophoto']=[carrier]
            conversion['extraVisual']={'orthophoto': [dict(local_spec,preparedVisual='regional-orthophoto')]}
        old=stage/'base.fpvscenery'; manifest=convert.convert(conversion,stage,old,prepared_visual=prepared_visual)
        with zipfile.ZipFile(old) as z: entries={n:z.read(n) for n in z.namelist()}
        doc=manifest['scenery']; manifest['version']=2; doc['minimumAppVersion']='0.21.1'
        # Canonical ENU geometry; original converter uses a legacy frame for bounds.
        # Import recomputes bounds. Recompute here using canonical frame too.
        corners=[]
        for asset in doc['assets']:
            b=asset['model']['localBounds'];corners.extend([[b[x],b[1+y],b[2+z]] for x in (0,3) for y in (0,3) for z in (0,3)])
        geo=frame.to_geographic(corners);doc['bounds']=dict(west=float(geo[:,0].min()),east=float(geo[:,0].max()),south=float(geo[:,1].min()),north=float(geo[:,1].max()))
        cover=[list(map(list,aoi.exterior.coords[:-1]))]; masks=[frame.to_geographic(np.column_stack([r,np.zeros(len(r))]))[:,:2].tolist() for r in replacement]
        if masks: cover=masks
        doc.setdefault('extensions',{})['survey']=dict(version=1,producer=dict(application='FPVManager regional converter',version='1',reconstructionId=recipe['id'],method=recipe.get('producerMethod','official-geodata')),sourceReference=dict(horizontalCrs='; '.join(dict.fromkeys(s['crs'] for s in sources)),verticalDatum='; '.join(dict.fromkeys(s['vertical']+' '+s['crs'] for s in sources)),transformation='Offline PROJ to WGS84 ECEF and canonical ENU'),anchor=doc['anchor'],localFrame='ENU_METRES',accuracy={'method':'unverified'},coverage=cover,noData=[] if coverage else cover,replacementRegions={'buildings':masks,'terrain':[],'imagery':[]},resources={})
        if ground_bounds is not None:
            doc['minimumAppVersion']='0.21.9'
            survey=doc['extensions']['survey'];survey['resources']['orthophotoVisual']='orthophoto';survey['orthophotoBounds']=ground_bounds
        if identity_ids:
            doc['minimumAppVersion']='0.21.13'
            doc['extensions']['survey']['buildingFeatureIds']=identity_ids
            doc['replacement']={'schemaVersion':1,'buildings':{'enabled':True,'regions':[],
                'features':[{'provider':'swisstopo','property':'UUID','id':ident} for ident in identity_ids]},
                'terrain':{'enabled':False,'regions':[]}}
        entries['manifest.json']=convert.json_bytes(manifest); require(len(entries['manifest.json'])<=256*1024 and len(convert.json_bytes(doc))<=128*1024,'Manifest exceeds budget')
        package=data/(recipe['id']+'.fpvscenery')
        with zipfile.ZipFile(package,'x',compression=zipfile.ZIP_STORED,allowZip64=False) as z:
            for name,blob in entries.items():
                info=zipfile.ZipInfo(name);info.create_system=0;z.writestr(info,blob)
        require(package.stat().st_size<=64*MIB,'Package exceeds limit')
        rf=dict(schemaVersion=1,frame='WGS84_ENU_METRES',anchor=dict(zip(('longitude','latitude','heightM'),anchor)),source=dict(dataset='; '.join(dict.fromkeys(s['dataset'] for s in sources)),edition='; '.join(dict.fromkeys(s['edition'] for s in sources)),attribution=rf_attribution,license=rf_licence,horizontalReference='; '.join(dict.fromkeys(s['crs'] for s in sources)),verticalReference='; '.join(dict.fromkeys(s['vertical']+' '+s['crs'] for s in sources))),coverage=bounds,coverageComplete=bool(coverage_rf),noData=[],buildings=proxies)
        require(all(len(v)<=512 for v in rf['source'].values()) and all(len(p['id'])<=512 for p in proxies),'RF source/ID metadata too long')
        memberships=0
        for p in proxies:
            x,y=zip(*p['footprint']);cells=(math.floor(max(x)/250)-math.floor(min(x)/250)+1)*(math.floor(max(y)/250)-math.floor(min(y)/250)+1);require(cells<=64,'RF proxy index exceeds per-building limit');memberships+=cells
        require(memberships<=16384,'RF index exceeds limit');rfpath=data/(recipe['id']+'.rf.json');write_json(rfpath,rf);require(rfpath.stat().st_size<=2*MIB,'RF output exceeds limit')
        locked=copy.deepcopy(recipe)
        for key in ('buildings','rasters','contextSources'):
            for spec in locked.get(key,[]):spec['path']=str((base/spec['path']).resolve())
        write_json(data/'recipe.json',locked)
        write_json(data/'report.json',{'schemaVersion':1,'buildings':count,'surfaceDiagnostics':{k:v for k,v in face_report.items() if k!='roofDetailDiagnostics'},'buildingAppearance':appearance,'appearanceDiagnostics':appearance_stats,'orthophotoGroundDiagnostics':ground_stats,'roofDetailDiagnostics':roof_detail_stats,'visualLodPolicy':'detailed-shared' if identity_ids or appearance in ('lit','textured') and triangle_count+roof_detail_stats['triangles']<=25000 else 'simplified-envelope','coverageConfirmed':coverage,'rfCoverageComplete':bool(coverage_rf),'replacementCandidates':len(masks),'identityReplacementBuildings':len(identity_ids),'terrainReplacement':False,'sourceFiles':sources,'rasters':rasters,'contextSources':recipe.get('contextSources',[]),'packageSha256':sha(package),'rfSha256':sha(rfpath),'dependencies':{'pyproj':proj_version,'numpy':np.__version__,'shapely':shapely.__version__},'limitations':['Flat envelope RF proxies; unknown material; no survey accuracy claim','Whole intersecting buildings retained; no cut-open boundary meshes','Identity building replacement only when explicitly requested; no terrain replacement','Procedural facade/roof detail is not measured; Roof_solid is visual only, not collision/RF geometry']})
        data.rename(output)
    return output


def main():
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest='command',required=True)
    for cmd in ('discover','acquire','inspect','recipe','build'):
        q=sub.add_parser(cmd);q.add_argument('recipe',type=Path);q.add_argument('output',type=Path)
        if cmd=='acquire':
            q.add_argument('--cache',type=Path,required=True);q.add_argument('--review',type=Path,help='Explicit acquisition review and selected URLs (required for v2 plans)')
        if cmd=='recipe':q.add_argument('--acquired',type=Path,required=True)
        if cmd=='build':q.add_argument('--diagnostics',type=Path,help='Write bounded face diagnostics even when build fails (new file)')
    args=p.parse_args()
    try:
        recipe=read_json(args.recipe)
        if args.command=='discover': write_json(args.output,discover(recipe))
        elif args.command=='acquire': write_json(args.output,download(recipe,args.cache,review=read_json(args.review) if args.review else None))
        elif args.command=='inspect': write_json(args.output,inspect_sources(recipe))
        elif args.command=='recipe': write_json(args.output,make_recipe(recipe,read_json(args.acquired)))
        else:
            face_report=surface_report()
            if args.diagnostics:
                require(not args.diagnostics.exists(),'Diagnostics file already exists')
            try:
                build(recipe,args.recipe.parent,args.output,face_report)
            except Exception as error:
                if args.diagnostics:
                    write_json(args.diagnostics,dict(face_report,state='failed',error=str(error)))
                raise
            if args.diagnostics:write_json(args.diagnostics,dict(face_report,state='built'))
        print(f'Wrote {args.output}')
    except (OSError,ValueError,KeyError,TypeError,ImportError,re.error) as e:p.exit(2,f'Regional preparation failed: {e}\n')

if __name__=='__main__': main()

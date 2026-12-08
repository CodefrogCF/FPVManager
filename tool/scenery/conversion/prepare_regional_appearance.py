#!/usr/bin/env python3
"""Prepare a new appearance revision from a qualified local regional recipe."""
import argparse
import math
import re
from pathlib import Path
import regional as r


def prepare(locked, acquired=None, *, roof_solids=False, approve_redistribution=False):
    recipe=r.read_json(locked)
    r.require(recipe.get('buildings'),'Qualified locked regional recipe required')
    # Resolve existing paths before writing a recipe elsewhere.
    for key in ('buildings','rasters','contextSources'):
        for source in recipe.get(key,[]):
            source['path']=str(r.source_path(source,locked.parent))
    recipe['revision']=recipe.get('revision',1)+1
    recipe['buildingAppearance']='textured'
    recipe['roofSolidDetails']=roof_solids
    if acquired is not None:
        r.require(approve_redistribution,'Explicit orthophoto redistribution approval required')
        report=r.read_json(acquired)
        r.require(report.get('schemaVersion')==2 and report.get('area')==recipe['area'] and 0<len(report['sources'])<=16,'Acquisition must match locked area')
        rasters=[]; editions=set()
        for row in report['sources']:
            r.require(row['key']=='satelliteRaster' and row['dataset']=='ch.swisstopo.swissimage-dop10' and row['asset'].lower().endswith('.tif'),'Expected official SWISSIMAGE GeoTIFF')
            r.acquisition_rights(row['rights']);r.allowed_asset(row['href'],row['dataset'])
            # STAC item ID pins the exact edition; SHA is validated before use.
            match=re.fullmatch(r'swissimage-dop10_(\d{4})_\d+-\d+',row['item']);r.require(match is not None,'Unrecognized SWISSIMAGE edition');editions.add(match[1])
            instant=row.get('properties',{}).get('datetime')
            r.require(r.reviewed_text(instant),'SWISSIMAGE acquisition lacks dated STAC edition')
            spec=dict(row['rights'],kind='orthophoto',crs='EPSG:2056',edition=f"{row['item']} (STAC {instant})",redistributionAllowed=True,path=str(Path(row['path']).resolve()),sha256=row['sha256'],dataset=row['dataset'],href=row['href'],item=row['item'],asset=row['asset'],acquiredUtc=row['acquiredUtc'])
            path=r.source_path(spec,locked.parent)
            import rasterio
            with rasterio.open(path) as ds:
                r.require(ds.crs and ds.crs.to_epsg()==2056 and ds.count in (3,4) and all(d=='uint8' for d in ds.dtypes),'SWISSIMAGE asset is not LV95 RGB(A) byte data')
                # Avoid 4M-pixel clipping limit for a 200 m Lenzburg region.
                region=r.transform_shape(r.Transformer.from_crs(4326,2056,always_xy=True).transform,r.area(recipe))
                w,s,e,n=region.bounds
                spec['resolutionM']=max(.2,*ds.res,math.ceil(max(e-w,n-s)/1990*100)/100)
            rasters.append(spec)
        r.require(len(editions)==1,'Select one SWISSIMAGE edition per region')
        r.require(len({s['resolutionM'] for s in rasters})==1,'Inconsistent SWISSIMAGE resolution')
        recipe['rasters']=[s for s in recipe.get('rasters',[]) if s['kind']!='orthophoto']+rasters
    recipe['orthophotoRoofTextures']=any(s['kind']=='orthophoto' for s in recipe.get('rasters',[]))
    recipe['orthophotoGroundLayer']=recipe['orthophotoRoofTextures']
    recipe['orthophotoRoofColors']=False
    return recipe


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('locked',type=Path);p.add_argument('output',type=Path);p.add_argument('--roof-solids',action='store_true');p.add_argument('--orthophoto-acquired',type=Path);p.add_argument('--approve-redistribution',action='store_true')
    a=p.parse_args()
    try:
        r.write_json(a.output,prepare(a.locked,a.orthophoto_acquired,roof_solids=a.roof_solids,approve_redistribution=a.approve_redistribution));print('Wrote',a.output)
    except (ValueError,OSError,KeyError) as e:p.exit(2,f'Appearance preparation failed: {e}\n')

if __name__=='__main__':main()

#!/usr/bin/env python3
"""Extract bounded reference candidates from a reviewed local Swiss raster/LiDAR.
LiDAR canopy and structure returns are not the identity of a streamed model.
No asset download; no automatic production qualification.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from pyproj import CRS, Transformer
from swiss_precision_reference import precision, surface


def validate_crs(declared):
    if declared is None:
        raise ValueError('Source must declare its horizontal CRS')
    crs=CRS.from_user_input(declared)
    if not crs.to_2d().equals(CRS.from_epsg(2056),ignore_axis_order=True):
        raise ValueError('Expected LV95 horizontal coordinates')
    if crs.is_compound and not crs.equals(CRS('EPSG:2056+5728'),ignore_axis_order=True):
        raise ValueError('Source vertical CRS is not LN02')


def validate_bbox(box):
    w,s,e,n = box
    if not all(math.isfinite(v) for v in box) or not (2400000 <= w < e <= 2900000 and 1000000 <= s < n <= 1400000 and e-w <= 650 and n-s <= 650):
        raise ValueError('Use bounded LV95 AOI, at most 650 m per axis')


def raster_points(path,box,count):
    import rasterio
    w,s,e,n=box
    side=math.ceil(math.sqrt(count))
    with rasterio.open(path) as ds:
        validate_crs(ds.crs)
        if ds.count != 1 or ds.width*ds.height>100_000_000:
            raise ValueError('Expected bounded single-band elevation raster')
        coords=[(w+(e-w)*(i+.5)/side,s+(n-s)*(j+.5)/side) for j in range(side) for i in range(side)]
        # Sample actual raster cell centres to avoid mislabelling a nearest pixel.
        used=set(); result=[]
        for x,y in coords:
            row,col=ds.index(x,y)
            if not (0<=row<ds.height and 0<=col<ds.width) or (row,col) in used:
                continue
            used.add((row,col)); cx,cy=ds.xy(row,col)
            if not (w<=cx<=e and s<=cy<=n):continue
            value=next(ds.sample([(cx,cy)],masked=True))[0]
            if not np.ma.is_masked(value) and math.isfinite(float(value)) and -1000<=value<=10000:
                result.append([float(cx),float(cy),float(value)])
            if len(result)>=count:break
        return result


def select_lidar_chunk(x,y,z,classification,box,classes,side,best):
    """Keep highest classified return per spatial cell, not a reconstructed tree."""
    w,s,e,n=box
    x,y,z=np.asarray(x),np.asarray(y),np.asarray(z)
    mask=(x>=w)&(x<e)&(y>=s)&(y<n)&np.isfinite(z)&(z>=-1000)&(z<=10000)&np.isin(classification,classes)
    x,y,z,cl=x[mask],y[mask],z[mask],np.asarray(classification)[mask]
    cells=np.minimum(side-1,((x-w)/(e-w)*side).astype(int))+side*np.minimum(side-1,((y-s)/(n-s)*side).astype(int))
    # Stable tie-breaking independent of chunk size or point order.
    order=np.lexsort((cl,y,x,-z,cells))
    first=np.r_[True, np.diff(cells[order])!=0] if len(order) else np.array([],dtype=bool)
    for i in order[first]:
        key=int(cells[i]); candidate=[float(x[i]),float(y[i]),float(z[i]),int(cl[i])]
        previous=best.get(key)
        rank=lambda p:(-p[2],p[0],p[1],p[3])
        if previous is None or rank(candidate)<rank(previous):best[key]=candidate


def lidar_points(path,box,count,classes):
    import laspy
    side=math.ceil(math.sqrt(count));best={}
    with laspy.open(path) as reader:
        validate_crs(reader.header.parse_crs())
        if reader.header.point_count>100_000_000:
            raise ValueError('Crop LiDAR to at most 100 million points first')
        for p in reader.chunk_iterator(250_000):
            select_lidar_chunk(p.x,p.y,p.z,np.asarray(p.classification),box,classes,side,best)
    return [best[k] for k in sorted(best)][:count]


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--kind',choices=('terrain','vegetation','structures'),required=True)
    p.add_argument('--source',type=Path,required=True);p.add_argument('--sha256',required=True)
    p.add_argument('--edition',required=True);p.add_argument('--bbox-lv95',type=float,nargs=4,required=True)
    p.add_argument('--reviewed-ln02',action='store_true',required=True,help='Confirm vertical CRS and source edition/rights reviewed')
    p.add_argument('--class-code',type=int,nargs='+',help='Explicit reviewed LAS classes for this edition')
    p.add_argument('--count',type=int,default=36);p.add_argument('--online-precision',action='store_true')
    p.add_argument('--output',type=Path,required=True); args=p.parse_args()
    validate_bbox(args.bbox_lv95)
    if not 1<=args.count<=64 or not args.edition.strip():p.error('Expected 1–64 points and reviewed edition')
    if not 0<args.source.stat().st_size<=2*1024**3:p.error('Source file exceeds 2 GiB local inspection budget')
    with args.source.open('rb') as stream:digest=hashlib.file_digest(stream,'sha256').hexdigest()
    if digest!=args.sha256.lower():p.error('Source SHA-256 mismatch')
    if args.kind=='terrain':
        if args.class_code:p.error('Raster does not accept classification codes')
        points=raster_points(args.source,args.bbox_lv95,args.count)
    else:
        if not args.class_code or any(not 0<=v<=255 for v in args.class_code):p.error('Select reviewed LAS classes explicitly')
        points=lidar_points(args.source,args.bbox_lv95,args.count,args.class_code)
    if not points:p.error('No usable reference candidates')
    controls=[]
    for pt in points:
        result=precision(pt[:3]) if args.online_precision else surface(pt[:3])
        lon,lat,h=result['wgs84']
        control={'longitude':lon,'latitude':lat,'sourceLn02HeightM':pt[2],
                 'sourceEllipsoidHeightM':h,'reference':result,'identityStatus':'unverified-reference-candidate'}
        if len(pt)>3:control['classification']=pt[3]
        controls.append(control)
    report={'source':str(args.source.name),'sourceSha256':digest,'edition':args.edition,
        'kind':args.kind,'bboxLv95':args.bbox_lv95,'mode':'precision' if args.online_precision else 'surface',
        'requested':args.count,'selected':len(controls),'streamControls':controls,
        'qualification':'reference-candidates-only; match surface/feature and edition independently', 'productionApproved':False}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with args.output.open('x',encoding='utf-8') as out:json.dump(report,out,indent=2,allow_nan=False);out.write('\n')
    print(f'Wrote {len(controls)} reference candidates; no production approval.')


if __name__=='__main__':main()

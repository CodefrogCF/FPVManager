#!/usr/bin/env python3
"""Compare a rendered terrain sample with LN02 and WGS84 reference heights.

Run explicitly, once per selected ground point. No renderer or scenery is
modified. A match is evidence at one point, not a provider-wide datum proof.
"""
import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys
from urllib.parse import urlencode

from pyproj import CRS, Transformer, network
from pyproj.exceptions import ProjError
import regional as r
from qualify_swiss_reference import install_grid


def compare(rendered, ln02, ellipsoid, tolerance=3.0):
    r.require(all(math.isfinite(v) for v in (rendered, ln02, ellipsoid, tolerance)) and 0<tolerance<=5,
              'Invalid height or tolerance')
    d_ln02=rendered-ln02
    d_ellipsoid=rendered-ellipsoid
    matches_ln02=abs(d_ln02)<=tolerance
    matches_ellipsoid=abs(d_ellipsoid)<=tolerance
    match=('consistent-with-ln02' if matches_ln02 and not matches_ellipsoid else
           'consistent-with-ellipsoid' if matches_ellipsoid and not matches_ln02 else
           'inconclusive')
    return dict(renderedHeightM=rendered,referenceLn02M=ln02,
                referenceEllipsoidM=ellipsoid,ellipsoidMinusLn02M=ellipsoid-ln02,
                renderedMinusLn02M=d_ln02,renderedMinusEllipsoidM=d_ellipsoid,
                toleranceM=tolerance,pointAssessment=match,
                limitations='Single rendered terrain sample; not a provider-wide datum or survey accuracy certification; no correction applied.')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--lon',type=float,required=True)
    parser.add_argument('--lat',type=float,required=True)
    parser.add_argument('--rendered-height',type=float,required=True,help='Terrain-only height displayed by FPVManager at the same coordinate')
    source=parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--live',action='store_true',help='One explicit official point-height API query')
    source.add_argument('--ln02-height',type=float,help='Independent known LN02 ground height at this exact coordinate')
    parser.add_argument('--report',type=Path)
    args=parser.parse_args()
    try:
        r.require(5<args.lon<12 and 45<args.lat<49,'Expected coordinates in Swiss reference area')
        network.set_network_enabled(False)
        grid=install_grid(False)
        x,y=Transformer.from_crs(4326,2056,always_xy=True).transform(args.lon,args.lat,errcheck=True)
        evidence=None
        if args.live:
            url='https://api3.geo.admin.ch/rest/services/height?'+urlencode(dict(easting=f'{x:.3f}',northing=f'{y:.3f}',sr=2056))
            response=json.loads(r.fetch(url));ln02=float(response['height']);evidence=dict(url=url,response=response,referenceAssumption='Swiss official ground-height service, LN02; confirm against source metadata if ambiguous')
        else:
            ln02=args.ln02_height
        r.require(math.isfinite(ln02) and -1000<ln02<10000,'Invalid reference terrain height')
        frame=r.CanonicalFrame([args.lon,args.lat,0])
        lon,lat,h=frame.transformer(CRS('EPSG:2056+5728'),4979).transform(x,y,ln02,errcheck=True)
        result=dict(schemaVersion=1,checkedUtc=datetime.now(timezone.utc).isoformat(),longitude=args.lon,latitude=args.lat,lv95=[x,y],transformedWgs84=[lon,lat,h],heightGridSha256=r.sha(grid),referenceEvidence=evidence,**compare(args.rendered_height,ln02,float(h)))
        if args.report:r.write_json(args.report,result)
        print(json.dumps(result,indent=2,ensure_ascii=False,allow_nan=False))
        return 0
    except (OSError,ValueError,KeyError,TypeError,RuntimeError,ProjError) as error:
        print(f'Terrain comparison failed: {error}',file=sys.stderr)
        return 1


if __name__=='__main__':
    raise SystemExit(main())

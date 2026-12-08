"""Shared offline vertical reference grid; ETRS89/WGS84 approximation."""
from pathlib import Path
import hashlib
import struct
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
GRID_SHA = '533558782c5c30159264e1628de215a2446a9524f8e49af8deb8dcc83d370ae8'

class HeightGrid:
    def __init__(self, path=ROOT/'assets/geo/chgeo2004_ln02.bin'):
        data = Path(path).read_bytes()
        if hashlib.sha256(data).hexdigest() != GRID_SHA or data[:8] != b'CHLN02\x00\x01':
            raise ValueError('Bundled Swiss height-conversion grid is missing or modified')
        self.width, self.height, self.west, self.north, self.step = struct.unpack('<II3d', data[8:40])
        if (self.width, self.height, self.west, self.north) != (559, 253, 5.85, 47.85) or abs(self.step-1/120)>1e-12 or len(data)!=40+559*253*4:
            raise ValueError('Invalid Swiss grid dimensions or extent')
        self.values = np.frombuffer(data, dtype='<f4', offset=40).reshape(self.height, self.width)

    def offsets(self, lon, lat):
        lon,lat=np.broadcast_arrays(np.asarray(lon,dtype=float),np.asarray(lat,dtype=float))
        x, y = (lon-self.west)/self.step, (self.north-lat)/self.step
        if not np.isfinite(x).all() or not np.isfinite(y).all():
            raise ValueError('Invalid vertical coordinate')
        if np.any(x < 0) or np.any(y < 0) or np.any(x > self.width-1) or np.any(y > self.height-1):
            raise ValueError('Region is outside the bundled Swiss height-conversion coverage')
        c, r = np.minimum(x.astype(int), self.width-2), np.minimum(y.astype(int), self.height-2)
        dx, dy = x-c, y-r
        a,b,c0,d = self.values[r,c],self.values[r,c+1],self.values[r+1,c],self.values[r+1,c+1]
        if not all(np.all(np.isfinite(v)&(v>40)&(v<60)) for v in (a,b,c0,d)):
            raise ValueError('Swiss grid nodata cell')
        return (a*(1-dx)+b*dx)*(1-dy)+(c0*(1-dx)+d*dx)*dy

    def transform(self, lon, lat, height, source, target):
        h=np.asarray(height,dtype=float)
        lon,lat,h=np.broadcast_arrays(np.asarray(lon,dtype=float),np.asarray(lat,dtype=float),h)
        if not all(np.isfinite(v).all() for v in (lon,lat,h)) or np.any(np.abs(lon)>180) or np.any(np.abs(lat)>90):
            raise ValueError('Invalid vertical coordinate')
        known={'wgs84Ellipsoid','ln02','lhn95','dhhn2016','egm96','egm2008','besselEllipsoid'}
        if source not in known or target not in known:
            raise ValueError('Unknown or relative vertical reference')
        if source==target:
            return h.copy()
        if {source,target}!={'ln02','wgs84Ellipsoid'}:
            raise ValueError('Vertical transformation unavailable')
        result=h+self.offsets(lon,lat)*(1 if target=='wgs84Ellipsoid' else -1)
        if not np.isfinite(result).all():
            raise ValueError('Invalid transformed height')
        return result


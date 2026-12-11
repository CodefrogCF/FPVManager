"""Bounded render-only regional building textures in canonical ENU metres.

The building solids are not edited. Windows, doors and roof tiles are decorative;
orthophotos are nadir projections, not measured facade textures.
"""
import hashlib
from collections import defaultdict
import numpy as np
from PIL import Image, ImageDraw
import convert


def facade_texture(index):
    """A repeatable 3.2 x 3 m facade cell; all decorations are paint only."""
    colors=[(221,211,191),(230,218,199),(200,205,192),(214,192,170)]
    rng=np.random.default_rng(index+742)
    pixels=np.clip(np.array(colors[index])+rng.integers(-4,5,(256,256,1)),0,255).astype('uint8')
    image=Image.fromarray(pixels); d=ImageDraw.Draw(image)
    d.rectangle((0,0,255,7),fill=(194,185,170))
    d.rectangle((78,49,177,191),fill=(172,160,143))
    d.rectangle((84,55,171,185),fill=(86,93,97))
    d.rectangle((90,61,165,179),fill=(103,119,127))
    d.rectangle((124,60,130,180),fill=(222,217,202))
    d.rectangle((89,113,166,119),fill=(222,217,202))
    shutter=[(93,116,99),(121,91,76),(104,109,118),(98,112,88)][index]
    d.rectangle((55,53,77,187),fill=shutter);d.rectangle((178,53,200,187),fill=shutter)
    for y in range(60,187,8):
        d.line((57,y,75,y),fill=tuple(max(0,x-16) for x in shutter));d.line((180,y,198,y),fill=tuple(max(0,x-16) for x in shutter))
    d.rectangle((74,188,181,195),fill=(181,173,158))
    return image


def facade_atlas(index):
    # Sixteen 3 m rows, with one ground storey and a plain basement strip.
    cell=facade_texture(index).resize((256,128),Image.Resampling.LANCZOS)
    image=Image.new('RGB',(256,2048))
    for row in range(16):image.paste(cell,(0,row*128))
    d=ImageDraw.Draw(image); ground=14*128
    d.rectangle((76,ground+25,180,ground+127),fill=(175,164,147))
    d.rectangle((85,ground+32,171,ground+127),fill=(106,88,73))
    d.rectangle((96,ground+44,160,ground+116),outline=(137,117,94),width=2)
    d.ellipse((150,ground+88,156,ground+94),fill=(199,177,117))
    d.rectangle((0,15*128,255,2047),fill=(177,171,158))
    return image


def roof_texture(index):
    colors=[(161,93,72),(180,112,80),(125,126,119),(154,106,83)]
    rng=np.random.default_rng(index+510); pixels=np.clip(np.array(colors[index])+rng.integers(-6,7,(256,256,1)),0,255).astype('uint8')
    image=Image.fromarray(pixels);d=ImageDraw.Draw(image)
    color=tuple(max(0,c-22) for c in colors[index]);
    for y in range(0,256,32):
        d.line((0,y,255,y),fill=color,width=2)
        for x in range(-32 if y%64 else 0,256,32):d.line((x,y,x,y+31),fill=color,width=1)
    return image


def build_visual(models, identities, frame, ortho_path=None, roof_only=None, ground_heights=None):
    """Batch by shared material, preserve source vertices and UV seams."""
    from pyproj import Transformer
    atlas=None; valid=None; inverse=None; transform=None
    if ortho_path is not None:
        import rasterio
        with rasterio.open(ortho_path) as ds:
            convert.require(ds.width<=4096 and ds.height<=4096,'Orthophoto atlas exceeds 4096 pixels per axis')
            rgb=ds.read([1,2,3]); valid=ds.dataset_mask()>0
            # Extend real colors a short distance into masked pixels solely for
            # texture filtering. Coverage remains the original mask, so these
            # artificial pixels can never qualify a roof triangle.
            if valid.any() and not valid.all():
                from rasterio.fill import fillnodata
                for band in rgb:
                    fillnodata(band,mask=valid.astype('uint8'),max_search_distance=16)
            atlas=Image.fromarray(np.moveaxis(rgb,0,-1))
            inverse=~ds.transform;transform=Transformer.from_crs(4326,ds.crs,always_xy=True)
    batches=defaultdict(list); stats={'orthophotoTriangles':0,'proceduralRoofTriangles':0,'facadeTriangles':0,'plainTriangles':0}
    roof_only=roof_only or [False]*len(models)
    ground_heights=ground_heights or [None]*len(models)
    for model,ident,only_roof,ground in zip(models,identities,roof_only,ground_heights):
        tris=model.v[model.f].astype(float); normals=np.cross(tris[:,1]-tris[:,0],tris[:,2]-tris[:,0]); normals/=np.linalg.norm(normals,axis=1)[:,None]
        base=float(model.v[:,2].min()); mid=tris.mean(axis=1)
        ground=base if ground is None else ground
        facade_origin=ground-3
        use_atlas=model.v[:,2].max()<=facade_origin+48 and ground>=base and ground<=model.v[:,2].max()
        k=int(hashlib.sha256(ident.encode()).hexdigest()[:8],16)%4
        roof=(np.abs(normals[:,2])>=.35)&(mid[:,2]>base+.05)
        wall=(np.abs(normals[:,2])<.35)&(~roof)
        if only_roof: wall[:]=False
        if atlas is not None and roof.any():
            geo=frame.to_geographic(tris.reshape(-1,3)); x,y=transform.transform(geo[:,0],geo[:,1]); x,y=np.asarray(x),np.asarray(y); col,row=inverse.a*x+inverse.b*y+inverse.c,inverse.d*x+inverse.e*y+inverse.f; coords=np.column_stack([col,row]).reshape(-1,3,2)
        for i,t in enumerate(tris):
            if roof[i]:
                if atlas is not None:
                    q=coords[i]; lo=np.floor(q.min(0)-1).astype(int); hi=np.ceil(q.max(0)+1).astype(int)
                    # Conservative pixel bounding box and one-pixel filter margin;
                    # never turn masked black into a supposed roof texture.
                    if (lo>=0).all() and hi[0]<atlas.width and hi[1]<atlas.height and valid[lo[1]:hi[1]+1,lo[0]:hi[0]+1].all():
                        batches[('ortho',0)].append((t,q/np.array([atlas.width,atlas.height])));stats['orthophotoTriangles']+=1;continue
                batches[('roof',k)].append((t,t[:,:2]/2.4));stats['proceduralRoofTriangles']+=1
            elif wall[i]:
                n=normals[i,:2];axis=np.array([-n[1],n[0]])/np.linalg.norm(n)
                # Canonicalize sign so adjacent coplanar triangles agree.
                if axis[0]<-1e-7 or (abs(axis[0])<=1e-7 and axis[1]<0):axis=-axis
                uv=np.column_stack([t[:,:2]@axis/3.2,np.clip(1-(t[:,2]-facade_origin)/48,0,1-1/2048) if use_atlas else -(t[:,2]-base)/3.0])
                batches[('facade-atlas' if use_atlas else 'facade',k)].append((t,uv));stats['facadeTriangles']+=1
            else:
                batches[('plain',k)].append((t,np.zeros((3,2))));stats['plainTriangles']+=1
    meshes=[]
    for (kind,k),parts in sorted(batches.items()):
        pos=np.concatenate([p[0] for p in parts]);uv=np.concatenate([p[1] for p in parts]); faces=np.arange(len(pos)).reshape(-1,3)
        image=atlas if kind=='ortho' else roof_texture(k) if kind=='roof' else facade_texture(k) if kind=='facade' else facade_atlas(k) if kind=='facade-atlas' else None
        mesh=convert.Mesh(pos,faces,uv if image is not None else None,image);mesh.flat_lit=True
        if image is None:mesh.base_color=[.66,.61,.53]
        else:mesh.texture_wrap=(33071 if kind=='ortho' else 10497,33071 if kind in ('ortho','facade-atlas') else 10497)
        meshes.append(mesh)
    return meshes,stats


def build_ground_image(path, frame):
    """Create a WGS84 geographic RGBA texture carrier, never a terrain mesh."""
    import rasterio
    from rasterio.warp import reproject, transform_bounds, Resampling
    from rasterio.transform import from_bounds
    with rasterio.open(path) as ds:
        west,south,east,north=transform_bounds(ds.crs,'EPSG:4326',*ds.bounds,densify_pts=21)
        convert.require(-180<west<east<180 and -90<south<north<90,'Invalid orthophoto rectangle')
        # Preserve local metric sampling on both axes; cap the same pixel budget.
        width,height=ds.width,ds.height
        transform=from_bounds(west,south,east,north,width,height)
        src=np.concatenate([ds.read([1,2,3]),ds.dataset_mask()[None,:,:]],axis=0)
        rgba=np.zeros((4,height,width),dtype='uint8')
        for i in range(4):
            reproject(src[i],rgba[i],src_transform=ds.transform,src_crs=ds.crs,
                      dst_transform=transform,dst_crs='EPSG:4326',resampling=Resampling.nearest)
        rgba[:3,rgba[3]==0]=0
        valid=int(np.count_nonzero(rgba[3]))
        convert.require(valid>0,'No valid ground orthophoto pixels')
        image=Image.fromarray(np.moveaxis(rgba,0,-1),'RGBA')
    # Carrier is a portable embedded-texture GLB. Its geometry is never rendered
    # by the app; the image is projected onto the active Cesium terrain.
    corners=frame.from_geo([(west,south,frame.anchor[2]),(east,south,frame.anchor[2]),(east,north,frame.anchor[2]),(west,north,frame.anchor[2])])
    mesh=convert.Mesh(corners,[[0,1,2],[0,2,3]],[[0,1],[1,1],[1,0],[0,0]],image)
    mesh.texture_wrap=(33071,33071)
    return mesh,[west,south,east,north],dict(width=width,height=height,validPixels=valid,pixels=width*height)

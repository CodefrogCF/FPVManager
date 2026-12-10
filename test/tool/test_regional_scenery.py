import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

ROOT=Path(__file__).resolve().parents[2]
if all(importlib.util.find_spec(x) for x in ('numpy','pyproj','PIL','shapely','fiona','trimesh','rasterio')):
    sys.path.insert(0,str(ROOT/'tool/scenery/conversion'))
    import regional as r
else:
    r=None


@unittest.skipIf(r is None,'Install scenery conversion requirements')
class RegionalTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.base=Path(self.temp.name)
        self.rights=dict(edition='synthetic-1',author='FPVManager tests',license='CC0-1.0',attribution='Synthetic building fixture',licenseUrl='https://creativecommons.org/publicdomain/zero/1.0/',licenseReviewedOn='2026-12-05',redistributionAllowed=True)
        self.recipe=dict(id='regional-test',name='Synthetic regional test',anchor=[8.2,47.4,450],area={'bbox':[8.199,47.399,8.201,47.401]})
        points=[[8.2,47.4],[8.2001,47.4],[8.2001,47.4001],[8.2,47.4001],[8.2,47.4]]
        self.source=self.base/'buildings.geojson';self.source.write_text(json.dumps({'type':'FeatureCollection','features':[{'type':'Feature','geometry':{'type':'Polygon','coordinates':[points]},'properties':{'id':'test-building','base':450,'roof':460}}]}))
        self.spec=dict(self.rights,path=self.source.name,sha256=r.sha(self.source),dataset='synthetic',crs='EPSG:4326',vertical='ellipsoidal',idField='id',geometryMode='footprint',baseField='base',roofField='roof')
        self.recipe['buildings']=[self.spec]

    def test_offline_build_reproducible_integrity_scale_and_unknown_coverage(self):
        for name in ('one','two'):
            output=r.build(self.recipe,self.base,self.base/name)
            with zipfile.ZipFile(output/'regional-test.fpvscenery') as z:
                self.assertIsNone(z.testzip());m=json.loads(z.read('manifest.json'));self.assertEqual(m['version'],2)
                for path,meta in m['files'].items():self.assertEqual(hashlib.sha256(z.read(path)).hexdigest(),meta['sha256'])
                self.assertEqual(m['scenery']['anchor']['heightM'],450);self.assertEqual(m['scenery']['scale'],1)
                self.assertTrue(m['scenery']['extensions']['survey']['noData']);self.assertFalse(m['scenery']['extensions']['survey']['replacementRegions']['terrain'])
                self.assertTrue(m['scenery']['extensions']['lods'])
            rf=json.loads((output/'regional-test.rf.json').read_text());self.assertFalse(rf['coverageComplete']);b=rf['buildings'][0];self.assertAlmostEqual(b['roofM']-b['baseM'],10,places=3)
            self.assertEqual(b['material'],'unknown');self.assertEqual(len(rf['buildings']),1)
        self.assertEqual(r.sha(self.base/'one/regional-test.fpvscenery'),r.sha(self.base/'two/regional-test.fpvscenery'))

    def test_lit_materials_keep_collision_rf_and_detailed_roof_lod(self):
        import struct
        import numpy as np
        legacy=r.build(dict(self.recipe,buildingAppearance='legacy'),self.base,self.base/'legacy')
        lit=r.build(self.recipe,self.base,self.base/'lit')
        self.assertEqual((legacy/'regional-test.rf.json').read_bytes(),(lit/'regional-test.rf.json').read_bytes())
        def read_package(output):
            with zipfile.ZipFile(output/'regional-test.fpvscenery') as z:
                manifest=json.loads(z.read('manifest.json'))['scenery']
                assets={a['id']:a for a in manifest['assets']}
                return manifest,assets,{k:z.read('assets/'+v['uri']) for k,v in assets.items()}
        old,old_assets,old_data=read_package(legacy)
        new,assets,data=read_package(lit)
        self.assertEqual(old['anchor'],new['anchor']);self.assertEqual(old['bounds'],new['bounds'])
        self.assertEqual(old_data['collision-0'],data['collision-0'])
        self.assertEqual(assets['visual']['uri'],assets['visual-low']['uri'])
        self.assertEqual(old_assets['visual']['model']['triangles'],assets['visual']['model']['triangles'])
        blob=data['visual'];size=struct.unpack_from('<I',blob,12)[0];doc=json.loads(blob[20:20+size]);binary=blob[28+size:]
        self.assertNotIn('KHR_materials_unlit',doc.get('extensionsUsed',[]))
        self.assertGreaterEqual(len(doc['materials']),2)
        for primitive in doc['meshes'][0]['primitives']:
            accessor=doc['accessors'][primitive['attributes']['NORMAL']];view=doc['bufferViews'][accessor['bufferView']]
            normals=np.frombuffer(binary[view['byteOffset']:view['byteOffset']+view['byteLength']],dtype='<f4').reshape(-1,3)
            self.assertTrue(np.allclose(np.linalg.norm(normals,axis=1),1,atol=1e-6))
            self.assertEqual(accessor['count'],doc['accessors'][primitive['attributes']['POSITION']]['count'])
        report=json.loads((lit/'report.json').read_text());self.assertEqual(report['visualLodPolicy'],'detailed-shared')

    def test_textured_visual_orthophoto_normals_and_unchanged_physics(self):
        import struct, numpy as np, rasterio
        from rasterio.transform import from_origin
        x,y=r.Transformer.from_crs(4326,2056,always_xy=True).transform(8.2,47.4)
        path=self.base/'ortho.tif'
        rgb=np.zeros((3,400,400),dtype='uint8');rgb[0]=np.arange(400,dtype='uint8');rgb[1]=120;rgb[2]=70
        with rasterio.open(path,'w',driver='GTiff',width=400,height=400,count=3,dtype='uint8',crs='EPSG:2056',transform=from_origin(x-200,y+200,1,1)) as dst:dst.write(rgb)
        raster=dict(self.rights,path=path.name,sha256=r.sha(path),dataset='synthetic-rgb',kind='orthophoto',crs='EPSG:2056',attribution='Synthetic RGB source')
        old=r.build(self.recipe,self.base,self.base/'original')
        recipe=dict(self.recipe,rasters=[raster],buildingAppearance='textured',orthophotoRoofTextures=True)
        new=r.build(recipe,self.base,self.base/'textured');again=r.build(recipe,self.base,self.base/'repeat')
        self.assertEqual(r.sha(new/'regional-test.fpvscenery'),r.sha(again/'regional-test.fpvscenery'))
        self.assertEqual(r.sha(old/'regional-test.rf.json'),r.sha(new/'regional-test.rf.json'))
        def files(output):
            with zipfile.ZipFile(output/'regional-test.fpvscenery') as z:
                m=json.loads(z.read('manifest.json'))['scenery'];return m,{a['id']:z.read('assets/'+a['uri']) for a in m['assets']}
        before,a=files(old);after,b=files(new)
        self.assertEqual(a['collision-0'],b['collision-0']);self.assertEqual(before['bounds'],after['bounds']);self.assertEqual(before['anchor'],after['anchor'])
        self.assertEqual(b['visual'],b['visual-low']);self.assertIn('Synthetic RGB source',after['source']['attribution'])
        size=struct.unpack_from('<I',b['visual'],12)[0];doc=json.loads(b['visual'][20:20+size]);binary=b['visual'][28+size:]
        self.assertGreaterEqual(len(doc['images']),2);self.assertNotIn('KHR_materials_unlit',doc.get('extensionsUsed',[]));self.assertIn('samplers',doc)
        for primitive in doc['meshes'][0]['primitives']:
            attrs=primitive['attributes'];count=doc['accessors'][attrs['POSITION']]['count'];self.assertEqual(doc['accessors'][attrs['NORMAL']]['count'],count)
            if 'TEXCOORD_0' in attrs:
                uv=doc['accessors'][attrs['TEXCOORD_0']];self.assertEqual(uv['count'],count);view=doc['bufferViews'][uv['bufferView']];self.assertTrue(np.isfinite(np.frombuffer(binary[view['byteOffset']:view['byteOffset']+view['byteLength']],dtype='<f4')).all())
        stats=json.loads((new/'report.json').read_text())['appearanceDiagnostics'];self.assertGreater(stats['orthophotoTriangles'],0);self.assertGreater(stats['facadeTriangles'],0)
        self.assertEqual(sum(stats.values()),next(x['model']['triangles'] for x in after['assets'] if x['id']=='visual'))
        # Entirely invalid atlas pixels must fall back, never display black data.
        from regional_appearance import build_visual
        frame=r.CanonicalFrame(self.recipe['anchor']);mesh=r.prism(r.box(-2,-2,2,2),0,10)
        with rasterio.open(path,'r+') as ds:ds.write_mask(np.zeros((400,400),dtype='uint8'))
        _,stats=build_visual([mesh],['fixture'],frame,path);self.assertEqual(stats['orthophotoTriangles'],0);self.assertGreater(stats['proceduralRoofTriangles'],0)

    def test_orthophoto_ground_carrier_mask_and_physics(self):
        import struct, numpy as np, rasterio
        from rasterio.transform import from_origin
        from PIL import Image
        x,y=r.Transformer.from_crs(4326,2056,always_xy=True).transform(8.2,47.4)
        path=self.base/'ortho-ground.tif'
        rgb=np.zeros((3,400,400),dtype='uint8');rgb[1]=120;rgb[2]=70
        mask=np.full((400,400),255,dtype='uint8');mask[:,:200]=0
        with rasterio.open(path,'w',driver='GTiff',width=400,height=400,count=3,dtype='uint8',crs='EPSG:2056',transform=from_origin(x-200,y+200,1,1)) as dst:
            dst.write(rgb);dst.write_mask(mask)
        raster=dict(self.rights,path=path.name,sha256=r.sha(path),dataset='synthetic-rgb',kind='orthophoto',crs='EPSG:2056',attribution='Synthetic RGB source')
        old=r.build(self.recipe,self.base,self.base/'no-ground')
        recipe=dict(self.recipe,rasters=[raster],buildingAppearance='textured',orthophotoRoofTextures=True,orthophotoGroundLayer=True)
        new=r.build(recipe,self.base,self.base/'ground');again=r.build(recipe,self.base,self.base/'ground-repeat')
        self.assertEqual(r.sha(new/'regional-test.fpvscenery'),r.sha(again/'regional-test.fpvscenery'))
        self.assertEqual(r.sha(old/'regional-test.rf.json'),r.sha(new/'regional-test.rf.json'))
        with zipfile.ZipFile(new/'regional-test.fpvscenery') as z, zipfile.ZipFile(old/'regional-test.fpvscenery') as baseline:
            doc=json.loads(z.read('manifest.json'))['scenery'];survey=doc['extensions']['survey']
            self.assertEqual(doc['minimumAppVersion'],'0.21.9');self.assertEqual(survey['resources']['orthophotoVisual'],'orthophoto')
            self.assertFalse(survey['replacementRegions']['terrain']);self.assertFalse(survey['replacementRegions']['imagery'])
            self.assertEqual(doc['collision']['assetIds'],['collision-0'])
            a=next(a for a in doc['assets'] if a['id']=='orthophoto');blob=z.read('assets/'+a['uri'])
            self.assertEqual(a['model']['textures'],1);size=struct.unpack_from('<I',blob,12)[0];glb=json.loads(blob[20:20+size]);binary=blob[28+size:]
            view=glb['bufferViews'][glb['images'][0]['bufferView']];png=Image.open(io.BytesIO(binary[view['byteOffset']:view['byteOffset']+view['byteLength']]))
            rgba=np.asarray(png);self.assertEqual(png.mode,'RGBA');self.assertGreater((rgba[:,:,3]==0).sum(),0);self.assertGreater((rgba[:,:,3]==255).sum(),0)
            self.assertTrue((rgba[:,:,:3][rgba[:,:,3]==0]==0).all())
            b=next(a for a in doc['assets'] if a['id']=='collision-0');self.assertEqual(z.read('assets/'+b['uri']),baseline.read('assets/'+b['uri']))
        stats=json.loads((new/'report.json').read_text())['orthophotoGroundDiagnostics'];self.assertGreater(stats['validPixels'],0);self.assertLess(stats['validPixels'],stats['pixels'])

    def test_roof_solids_only_matching_units_and_visual_only(self):
        import fiona, numpy as np
        frame=r.CanonicalFrame(self.recipe['anchor']);gdb=self.base/'roof.gdb'
        schema={'geometry':'3D MultiPolygon','properties':{'UUID':'str','GEBAEUDEEINHEIT':'str','GELAENDEPUNKT':'float'}}
        def feat(mesh,ident,unit):
            geo=frame.to_geographic(mesh.v);polys=[]
            for face in mesh.f:
                ring=[tuple(map(float,geo[i])) for i in face];polys.append([ring+[ring[0]]])
            return {'type':'Feature','geometry':{'type':'MultiPolygon','coordinates':polys},'properties':{'UUID':ident,'GEBAEUDEEINHEIT':unit,'GELAENDEPUNKT':450.}}
        with fiona.open(gdb,'w',driver='OpenFileGDB',layer='Building_solid',crs='EPSG:4326',schema=schema) as ds:ds.write(feat(r.prism(r.box(-3,-3,3,3),0,10),'b','unit'))
        with fiona.open(gdb,'w',driver='OpenFileGDB',layer='Roof_solid',crs='EPSG:4326',schema=schema) as ds:
            ds.write(feat(r.prism(r.box(-4,-4,4,4),10,10.3),'r','unit'));ds.write(feat(r.prism(r.box(10,10,12,12),10,10.3),'other','unmatched'))
        path=self.base/'roof.gdb.zip'
        with zipfile.ZipFile(path,'w') as z:
            for f in sorted(gdb.rglob('*')):
                if f.is_file():z.write(f,'roof.gdb/'+f.name)
        self.recipe['buildings']=[dict(self.spec,path=path.name,sha256=r.sha(path),dataset='ch.swisstopo.swissbuildings3d_3_0',idField='UUID',layer='Building_solid',geometryMode='surfaces')]
        from unittest.mock import patch
        from fiona.model import Geometry
        original_features=r.vector_features
        def features(path,spec,bounds,scratch):
            for f in original_features(path,spec,bounds,scratch):
                if spec.get('layer')=='Roof_solid' and f['properties']['UUID']=='r':
                    # Inject raw triangular faces after the actual GDB reader:
                    # GDB writing may regroup tiny rings as holes or snap them.
                    tiny=frame.to_geographic(np.array([[6.,6.,10.],[6.0001,6.,10.],[6.,6.0001,10.],[6.,6.,10.]]))
                    ring=[tuple(map(float,v)) for v in tiny]
                    geom=f['geometry'];polys=list(geom.coordinates) if geom.type=='MultiPolygon' else [geom.coordinates]
                    yield {'geometry':Geometry(type='MultiPolygon',coordinates=polys+[[ring]]),'properties':f['properties']}
                    yield {'geometry':Geometry(type='Polygon',coordinates=[ring]),'properties':{'UUID':'empty','GEBAEUDEEINHEIT':'unit'}}
                else:yield f
        before=r.build(dict(self.recipe,buildingAppearance='textured'),self.base,self.base/'no-roof')
        with patch.object(r,'vector_features',features):
            after=r.build(dict(self.recipe,buildingAppearance='textured',roofSolidDetails=True),self.base,self.base/'roof')
        self.assertEqual(r.sha(before/'regional-test.rf.json'),r.sha(after/'regional-test.rf.json'))
        stats=json.loads((after/'report.json').read_text())['roofDetailDiagnostics'];self.assertEqual(stats['objects'],1);self.assertEqual(stats['unmatched'],1);self.assertGreater(stats['triangles'],0)
        self.assertEqual(stats['collapsedTriangles'],2);self.assertEqual(stats['objectsWithCollapsedTriangles'],2)
        self.assertEqual(stats['skippedEmptyObjects'],1);self.assertEqual(stats['emptyFaces'],2)
        self.assertEqual({s['roofId'] for s in stats['collapseSamples']},{'r','empty'})
        self.assertEqual(json.loads((before/'report.json').read_text())['surfaceDiagnostics'],json.loads((after/'report.json').read_text())['surfaceDiagnostics'])
        def read(output):
            with zipfile.ZipFile(output/'regional-test.fpvscenery') as z:
                m=json.loads(z.read('manifest.json'))['scenery'];assets={a['id']:a for a in m['assets']};return assets,z.read('assets/'+assets['collision-0']['uri'])
        a,collision_a=read(before);b,collision_b=read(after)
        self.assertEqual(collision_a,collision_b);self.assertGreater(b['visual']['model']['triangles'],a['visual']['model']['triangles'])
        # An appreciable collapsed roof face must still fail with diagnostics.
        def bad_features(path,spec,bounds,scratch):
            yield from original_features(path,spec,bounds,scratch)
            if spec.get('layer')=='Roof_solid':
                thin=frame.to_geographic(np.array([[0.,0.,10.],[10.,0.,10.],[5.,.0004,10.],[0.,0.,10.]]))
                yield {'geometry':Geometry(type='Polygon',coordinates=[[tuple(map(float,v)) for v in thin]]),'properties':{'UUID':'bad','GEBAEUDEEINHEIT':'unit'}}
        recipe_path=self.base/'roof-failure.json';recipe_path.write_text(json.dumps(dict(self.recipe,buildingAppearance='textured',roofSolidDetails=True)))
        diag=self.base/'roof-diagnostics.json';out=self.base/'roof-failed'
        with patch.object(r,'vector_features',bad_features),patch.object(sys,'argv',['regional.py','build',str(recipe_path),str(out),'--diagnostics',str(diag)]):
            with self.assertRaises(SystemExit) as error:r.main()
        self.assertEqual(error.exception.code,2);self.assertFalse(out.exists())
        failure=json.loads(diag.read_text())['roofDetailDiagnostics']['failure']
        self.assertEqual(failure['roofId'],'bad');self.assertEqual(failure['faceIndex'],0)
        self.assertGreater(failure['collapsedAreaM2'],.0001)

    def test_prepare_appearance_requires_reviewed_orthophoto(self):
        from prepare_regional_appearance import prepare
        locked=self.base/'locked.json';locked.write_text(json.dumps(self.recipe),encoding='utf-8')
        output=prepare(locked);self.assertEqual(output['revision'],2);self.assertEqual(output['buildingAppearance'],'textured');self.assertFalse(output['orthophotoRoofTextures'])
        with self.assertRaisesRegex(ValueError,'redistribution approval'):prepare(locked,self.base/'not-read.json')
        import rasterio, numpy as np
        from rasterio.transform import from_origin
        path=self.base/'image.tif';item='swissimage-dop10_2024_2655-1248';dataset='ch.swisstopo.swissimage-dop10';asset=item+'_0.1_2056.tif'
        with rasterio.open(path,'w',driver='GTiff',width=10,height=10,count=3,dtype='uint8',crs='EPSG:2056',transform=from_origin(2655000,1249000,.1,.1)) as ds:ds.write(np.zeros((3,10,10),dtype='uint8'))
        row=dict(key='satelliteRaster',dataset=dataset,item=item,asset=asset,href=f'https://data.geo.admin.ch/{dataset}/{item}/{asset}',path=str(path),sha256=r.sha(path),properties={'datetime':'2024-01-01T00:00:00Z'},acquiredUtc='2026-12-05T00:00:00Z',rights=dict(self.rights,downloadAllowed=True))
        acquired=self.base/'acquired.json';report=dict(schemaVersion=2,area=self.recipe['area'],sources=[row]);acquired.write_text(json.dumps(report),encoding='utf-8')
        output=prepare(locked,acquired,approve_redistribution=True,roof_solids=True);self.assertTrue(output['orthophotoRoofTextures']);self.assertTrue(output['orthophotoGroundLayer']);self.assertTrue(output['roofSolidDetails']);self.assertEqual(output['rasters'][0]['resolutionM'],.2);self.assertEqual(output['rasters'][0]['sha256'],r.sha(path))
        mixed=dict(row,item='swissimage-dop10_2023_2656-1248')
        acquired.write_text(json.dumps(dict(report,sources=[row,mixed])),encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'one SWISSIMAGE edition'):prepare(locked,acquired,approve_redistribution=True)
        row['sha256']='0'*64;acquired.write_text(json.dumps(report),encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'SHA-256'):prepare(locked,acquired,approve_redistribution=True)


    def test_terrain_datum_point_comparison_never_applies_offset(self):
        from compare_swiss_terrain import compare
        self.assertEqual(compare(405.2,405,452.86)['pointAssessment'],'consistent-with-ln02')
        self.assertEqual(compare(453,405,452.86)['pointAssessment'],'consistent-with-ellipsoid')
        self.assertEqual(compare(430,405,452.86)['pointAssessment'],'inconclusive')
        self.assertEqual(compare(405,405,406)['pointAssessment'],'inconclusive')
        self.assertAlmostEqual(compare(405.2,405,452.86)['renderedMinusEllipsoidM'],-47.66)
        with self.assertRaises(ValueError):compare(float('nan'),405,452.86)

    def test_dedup_and_reject_unlicensed_or_changed_sources(self):
        self.recipe['buildings']=[self.spec,self.spec.copy()]
        out=r.build(self.recipe,self.base,self.base/'out');self.assertEqual(json.loads((out/'report.json').read_text())['buildings'],1)
        for field,value in [('sha256','0'*64),('redistributionAllowed',False)]:
            self.recipe['buildings']=[dict(self.spec,**{field:value})]
            with self.assertRaises(ValueError):r.build(self.recipe,self.base,self.base/'bad')
            self.assertFalse((self.base/'bad').exists())

    def test_area_selectors_and_limits(self):
        self.assertTrue(r.area({'area':{'centerRadius':[8.2,47.4,200]}}).is_valid)
        self.assertTrue(r.area({'area':{'polygon':r.mapping(r.area(self.recipe))}}).is_valid)
        with self.assertRaises(ValueError):r.area({'area':{'centerRadius':[8.2,47.4,300]}})

    def test_discovery_pagination_asset_selection_and_scope(self):
        ds=r.registry.load()['datasets']['buildingDownload3']; ident=ds['datasetId'];seen=[]
        recipe=dict(self.recipe,datasets=[dict(self.rights,key='buildingDownload3',datetime='2026-01-01/2026-12-31',assetPattern=r'.*\.gdb\.zip')])
        url=f'https://data.geo.admin.ch/{ident}/tile/tile.gdb.zip'
        item={'id':'tile','collection':ident,'geometry':r.mapping(r.area(recipe)),'assets':{'tile.gdb.zip':{'href':url,'file:size':12}}}
        def get(href):
            seen.append(href);return json.dumps({'type':'FeatureCollection','features':[item],'links':[{'rel':'next','href':ds['services']['stac']+'/items?cursor=2'}] if len(seen)==1 else []})
        result=r.discover(recipe,get=get);self.assertEqual(len(result['assets']),1);self.assertEqual(len(seen),2);self.assertTrue(all('bbox=' in u for u in seen))
        item['assets']['tile.gdb.zip']['href']='https://other.invalid/tile.gdb.zip'
        with self.assertRaises(ValueError):r.discover(recipe,get=get)

    def test_resume_and_hash_checked_cache(self):
        blob=b'hello world';dataset='ch.swisstopo.swissbuildings3d_3_0';url=f'https://data.geo.admin.ch/{dataset}/tile/file.gdb.zip';row=dict(dataset=dataset,href=url,size=len(blob),checksum='1220'+hashlib.sha256(blob).hexdigest(),rights=self.rights)
        plan={'schemaVersion':1,'assets':[row]};cache=self.base/'cache';cache.mkdir();name=hashlib.sha256(url.encode()).hexdigest()[:24]+'-file.gdb.zip';(cache/(name+'.part')).write_bytes(blob[:5]);(cache/(name+'.resume.json')).write_text(json.dumps({'href':url,'etag':'"version"'}))
        class Response(io.BytesIO):
            status=206;headers={'ETag':'"version"','Content-Range':'bytes 5-10/11'}
        class Opener:
            def open(_,req,timeout):
                self.assertEqual(req.get_header('Range'),'bytes=5-');return Response(blob[5:])
        result=r.download(plan,cache,Opener());self.assertEqual(result['sources'][0]['sha256'],hashlib.sha256(blob).hexdigest());self.assertEqual(r.download(plan,cache,Opener())['totalBytes'],len(blob))
        (cache/name).write_bytes(b'corrupt')
        with self.assertRaises(ValueError):r.download(plan,cache,Opener())

    def test_safe_gdb_archive_and_planar_surface(self):
        p=self.base/'tile.zip'
        with zipfile.ZipFile(p,'w') as z:z.writestr('root/test.gdb/a.gdbtable',b'data')
        self.assertEqual((r.extract_gdb(p,self.base/'extract')/'a.gdbtable').read_bytes(),b'data')
        p=self.base/'bad.zip'
        with zipfile.ZipFile(p,'w') as z:z.writestr('../test.gdb/a',b'data')
        with self.assertRaises(ValueError):r.extract_gdb(p,self.base/'bad')
        frame=r.CanonicalFrame([8.2,47.4,450]);ring=[[8.2,47.4,450],[8.2001,47.4,450],[8.2001,47.4,460],[8.2,47.4,460],[8.2,47.4,450]]
        self.assertEqual(len(r.surface_mesh([ring],frame,self.spec).f),2)

    def test_small_source_triangles_keep_winding_and_zero_faces_reported(self):
        import numpy as np
        frame=r.CanonicalFrame([8.2,47.4,450])
        spec={'crs':'LOCAL_ENU','vertical':'local','alreadyAligned':True}
        small=[[0,0,0],[.01,0,0],[0,.01,0],[0,0,0]]
        stats={};mesh=r.surface_mesh([small],frame,spec,stats)
        self.assertEqual(len(mesh.f),1)
        self.assertLess(stats['minTriangleAreaM2'],.0001)
        self.assertEqual(stats['collapsedTriangles'],0)
        a,b,c=mesh.v[mesh.f[0]]
        self.assertGreater(np.cross(b-a,c-a)[2],0)
        zero=[[0,0,0],[1,0,0],[1,0,0],[0,0,0]]
        tiny=[[0,0,0],[.0001,0,0],[0,.0001,0],[0,0,0]]
        report=r.surface_report()
        result=r.solid_mesh([[small],[zero],[tiny]],frame,spec,'solid',report)
        self.assertEqual(len(result.f),1)
        self.assertEqual(report['sourceTriangles'],3)
        self.assertEqual(report['emptyFaces'],2)
        self.assertEqual(report['collapsedTriangles'],2)
        self.assertEqual([x['faceIndex'] for x in report['collapseSamples']],[1,2])
        with self.assertRaisesRegex(ValueError,'no nondegenerate faces'):
            r.solid_mesh([[zero]],frame,spec,'empty',r.surface_report())
        self.assertIsNone(r.solid_mesh([[zero]],frame,spec,'optional-roof',r.surface_report(),allow_empty=True))

    def test_meaningful_collapse_and_invalid_polygon_remain_blocking(self):
        frame=r.CanonicalFrame([8.2,47.4,450])
        spec={'crs':'LOCAL_ENU','vertical':'local','alreadyAligned':True}
        # Thin but significant area: existing quantization would erase it.
        thin=[[0,0,0],[10,0,0],[5,.0004,0],[0,0,0]]
        report=r.surface_report()
        with self.assertRaisesRegex(ValueError,'Building test, face 0: Nontrivial face'):
            r.solid_mesh([[thin]],frame,spec,'test',report)
        self.assertEqual(report['failure']['faceIndex'],0)
        self.assertGreater(report['failure']['collapsedAreaM2'],.0001)
        self.assertEqual(report['failure']['sourceCoordinatesSample'],[thin])
        bowtie=[[0,0,0],[2,2,0],[0,2,0],[2,0,0],[0,0,0]]
        with self.assertRaisesRegex(ValueError,'Invalid 3D face'):
            r.surface_mesh([bowtie],frame,spec)

    def test_build_failure_diagnostics_written_without_partial_package(self):
        import subprocess
        # A valid source hash but invalid recipe: diagnostics must survive.
        recipe=dict(self.recipe,anchor=None)
        path=self.base/'recipe.json';path.write_text(json.dumps(recipe))
        output=self.base/'failed-output';diag=self.base/'diagnostics.json'
        result=subprocess.run([sys.executable,str(ROOT/'tool/scenery/conversion/regional.py'),'build',str(path),str(output),'--diagnostics',str(diag)],capture_output=True,text=True)
        self.assertEqual(result.returncode,2,result.stderr)
        self.assertFalse(output.exists())
        report=json.loads(diag.read_text());self.assertEqual(report['state'],'failed')
        self.assertIn('ellipsoid anchor',report['error'])

    def test_real_openfilegdb_reader_with_synthetic_feature(self):
        import fiona
        gdb=self.base/'test.gdb'
        feature=json.loads(self.source.read_text())['features'][0];feature['properties']['base']=450.;feature['properties']['roof']=460.
        with fiona.open(gdb,'w',driver='OpenFileGDB',layer='buildings',crs='EPSG:4326',schema={'geometry':'Polygon','properties':{'id':'str','base':'float','roof':'float'}}) as dst:dst.write(feature)
        zipped=self.base/'gdb.zip'
        with zipfile.ZipFile(zipped,'w') as z:
            for p in sorted(gdb.rglob('*')):
                if p.is_file():z.write(p,'test.gdb/'+p.name)
        self.recipe['buildings']=[dict(self.spec,path=zipped.name,sha256=r.sha(zipped),layer='buildings')]
        out=r.build(self.recipe,self.base,self.base/'gdb-out');self.assertEqual(json.loads((out/'report.json').read_text())['buildings'],1)

    def test_raster_clip_preserves_zero_and_attribution(self):
        import rasterio
        import numpy as np
        from rasterio.transform import from_origin
        x,y=r.Transformer.from_crs(4326,2056,always_xy=True).transform(8.2,47.4)
        path=self.base/'rgb.tif'
        with rasterio.open(path,'w',driver='GTiff',width=400,height=400,count=3,dtype='uint8',crs='EPSG:2056',transform=from_origin(x-200,y+200,1,1)) as dst:dst.write(np.zeros((3,400,400),dtype='uint8'))
        raster=dict(self.rights,path=path.name,sha256=r.sha(path),dataset='synthetic-rgb',kind='orthophoto',crs='EPSG:2056',attribution='Synthetic RGB source')
        self.recipe.update(rasters=[raster],orthophotoRoofColors=True)
        out=r.build(self.recipe,self.base,self.base/'rgb-out')
        with rasterio.open(out/'orthophoto.tif') as ds:self.assertGreater(int((ds.dataset_mask()>0).sum()),1000);self.assertEqual(int(ds.read().max()),0)
        with zipfile.ZipFile(out/'regional-test.fpvscenery') as z:
            m=json.loads(z.read('manifest.json'));self.assertIn('Synthetic RGB source',m['scenery']['source']['attribution'])
        rf=json.loads((out/'regional-test.rf.json').read_text());self.assertNotIn('Synthetic RGB source',rf['source']['attribution'])

    def test_recipe_binding_preserves_reviewed_provenance(self):
        rights=dict(self.rights,key='buildingDownload3'); row=dict(rights=rights,path=str(self.source),sha256=r.sha(self.source),dataset='official-test',href='https://data.geo.admin.ch/example',item='item',asset='asset',acquiredUtc='2026-12-05T00:00:00Z')
        config=dict(self.recipe,adapters={'buildingDownload3':dict(crs='EPSG:4326',vertical='ellipsoidal',geometryMode='footprint',idField='id',baseField='base',roofField='roof')})
        bound=r.make_recipe(config,{'schemaVersion':1,'sources':[row]});self.assertEqual(bound['buildings'][0]['sha256'],row['sha256']);self.assertEqual(bound['buildings'][0]['acquiredUtc'],row['acquiredUtc'])

    def test_metadata_only_discovery_and_explicit_selection(self):
        key='buildingDownload3';desc=r.registry.load()['datasets'][key];dataset=desc['datasetId']
        region={'area':self.recipe['area'],'datasets':[{'key':key}]}
        item='swissbuildings3d_3_0_2024_1090-13'; nation='swissbuildings3d_3_0_2026'
        def feature(ident, formats):
            return {'id':ident,'collection':dataset,'geometry':r.mapping(r.area(region)), 'properties':{'datetime':'2024-01-01T00:00:00Z'}, 'assets':{ident+ext:{'href':f'https://data.geo.admin.ch/{dataset}/{ident}/{ident}{ext}'} for ext in formats}}
        items=[feature(item,['.gdb.zip','.dwg.zip']),feature(nation,['.gdb.zip'])]
        def get(url):
            self.assertNotIn('datetime=',url); return json.dumps({'type':'FeatureCollection','features':items,'links':[]})
        plan=r.discover(region,get=get);self.assertEqual(plan['schemaVersion'],2);self.assertEqual(len(plan['assets']),3);self.assertNotIn('rights',plan['assets'][0])
        selected=next(x['href'] for x in plan['assets'] if x['item']==item and x['asset'].endswith('.gdb.zip'))
        review={'schemaVersion':1,'area':region['area'],'selectedAssets':[selected],'datasets':{key:dict(self.rights,downloadAllowed=True)}}
        self.assertEqual(len(r.reviewed_assets(plan,review)),1);self.assertNotIn('edition',r.reviewed_assets(plan,review)[0]['rights'])
        class Never:
            def open(self,*args,**kwargs): raise AssertionError('Network must not be reached')
        for bad in (None,dict(review,selectedAssets=['https://invalid.example/x']),dict(review,area={'bbox':[8,47,9,48]}),dict(review,datasets={key:dict(self.rights,downloadAllowed=False)}),dict(review,selectedAssets=[x['href'] for x in plan['assets'] if x['item']==item])):
            with self.assertRaises(ValueError):r.download(plan,self.base/'cache',Never(),review=bad)
        self.assertFalse((self.base/'cache').exists())
        region['datasets'][0]['itemPattern']=item;region['datasets'][0]['assetPattern']=r'.*\.gdb\.zip'
        self.assertEqual(len(r.discover(region,get=get)['assets']),1)

    def test_v2_acquisition_and_recipe_rights_are_separate(self):
        key='buildingDownload3';dataset=r.registry.load()['datasets'][key]['datasetId'];item='tile-2024';asset='tile.gdb.zip';url=f'https://data.geo.admin.ch/{dataset}/{item}/{asset}'
        blob=self.source.read_bytes();plan={'schemaVersion':2,'area':self.recipe['area'],'assets':[dict(key=key,dataset=dataset,item=item,asset=asset,href=url,size=len(blob),checksum='1220'+hashlib.sha256(blob).hexdigest())]}
        licence={k:v for k,v in self.rights.items() if k not in ('edition','redistributionAllowed')};licence['downloadAllowed']=True
        review={'schemaVersion':1,'area':plan['area'],'selectedAssets':[url],'datasets':{key:licence}}
        class Response(io.BytesIO):
            status=200;headers={'ETag':'"v1"','Content-Length':str(len(blob))}
        class Opener:
            def open(self,req,timeout): return Response(blob)
        acquired=r.download(plan,self.base/'cache',Opener(),review=review);self.assertEqual(acquired['schemaVersion'],2)
        config=dict(self.recipe,editions={item:'2024'},redistributionAllowed={key:False},adapters={key:dict(crs='EPSG:4326',vertical='ellipsoidal',geometryMode='footprint',idField='id',baseField='base',roofField='roof',layer='buildings')})
        bound=r.make_recipe(config,acquired);self.assertFalse(bound['buildings'][0]['redistributionAllowed']);self.assertEqual(bound['buildings'][0]['edition'],'2024')
        with self.assertRaisesRegex(ValueError,'redistribution permission'):r.build(bound,self.base,self.base/'blocked')
        self.assertFalse((self.base/'blocked').exists())
        for bad in (dict(config,editions={}),dict(config,area={'centerRadius':[8.2,47.4,150]}),dict(config,redistributionAllowed={}),dict(config,adapters={key:dict(config['adapters'][key],layer='REVIEW_ACTUAL_LAYER')})):
            with self.assertRaises(ValueError):r.make_recipe(bad,acquired)
        Path(acquired['sources'][0]['path']).write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'SHA-256'):r.make_recipe(config,acquired)

    def test_inspect_verified_gdb_schema(self):
        import fiona
        gdb=self.base/'inspect.gdb';feature=json.loads(self.source.read_text())['features'][0]
        with fiona.open(gdb,'w',driver='OpenFileGDB',layer='buildings',crs='EPSG:4326',schema={'geometry':'Polygon','properties':{'id':'str','base':'int','roof':'int'}}) as dst:dst.write(feature)
        path=self.base/'inspect.gdb.zip'
        with zipfile.ZipFile(path,'w') as z:
            for f in sorted(gdb.rglob('*')):
                if f.is_file():z.write(f,'inspect.gdb/'+f.name)
        report={'schemaVersion':2,'sources':[dict(path=str(path),sha256=r.sha(path),asset=path.name,item='test')]}
        result=r.inspect_sources(report)['sources'][0]['layers'][0];self.assertEqual(result['layer'],'buildings');self.assertIn('id',result['fields']);self.assertEqual(result['featureCount'],1)
        report['sources'][0]['sha256']='0'*64
        with self.assertRaises(ValueError):r.inspect_sources(report)


    def test_swiss_reference_geometry_and_id_preflight(self):
        import fiona
        import qualify_swiss_reference as q
        x,y=r.Transformer.from_crs(4326,2056,always_xy=True).transform(8.2,47.4)
        corners=[(x,y,400),(x+10,y,400),(x+10,y+10,400),(x,y+10,400),
                 (x,y,410),(x+10,y,410),(x+10,y+10,410),(x,y+10,410)]
        faces=[]
        for ids in ((0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)):
            for tri in ((ids[0],ids[1],ids[2]),(ids[0],ids[2],ids[3])):
                faces.append([[corners[i] for i in (*tri,tri[0])]])
        gdb=self.base/'solid.gdb'
        with fiona.open(gdb,'w',driver='OpenFileGDB',layer='Building_solid',crs='EPSG:2056',schema={'geometry':'3D MultiPolygon','properties':{'UUID':'str','EGID':'int','DACH_MAX':'float'}}) as dst:
            dst.write({'geometry':{'type':'MultiPolygon','coordinates':faces},'properties':{'UUID':'solid-1','EGID':123,'DACH_MAX':410.}})
        path=self.base/'tile_2056_5728.gdb.zip'
        with zipfile.ZipFile(path,'w') as z:
            for f in sorted(gdb.rglob('*')):
                if f.is_file():z.write(f,'solid.gdb/'+f.name)
        row=dict(key='buildingDownload3',dataset=q.DATASET,item='tile',asset=path.name,href=f'https://data.geo.admin.ch/{q.DATASET}/tile/{path.name}',path=str(path),sha256=r.sha(path),rights=dict(self.rights,downloadAllowed=True))
        acquired={'schemaVersion':2,'area':self.recipe['area'],'sources':[row]}
        report={};_,_,buildings=q.scan_buildings(acquired,report,stream_controls=True)
        self.assertEqual(report['selectedBuildings'],1)
        self.assertAlmostEqual(buildings[0]['roofControlSource'][2],410)
        self.assertTrue(x<buildings[0]['roofControlSource'][0]<x+10)
        self.assertTrue(y<buildings[0]['roofControlSource'][1]<y+10)
        self.assertEqual(buildings[0]['uuid'],'solid-1');self.assertEqual(buildings[0]['egid'],123)
        self.assertEqual(buildings[0]['surfaces'],12);self.assertEqual(buildings[0]['maxLn02M'],410)
        # Actual 3D MultiPolygon reader and package construction, with synthetic
        # ellipsoidal heights (NOT a validation of the official LN02 conversion).
        self.recipe['buildings']=[dict(self.spec,path=path.name,sha256=r.sha(path),layer='Building_solid',crs='EPSG:2056',geometryMode='surfaces',idField='UUID')]
        result=r.build(self.recipe,self.base,self.base/'solid-output')
        report=json.loads((result/'report.json').read_text())
        self.assertEqual(report['buildings'],1)
        self.assertEqual(report['surfaceDiagnostics']['sourceTriangles'],12)
        self.assertEqual(report['surfaceDiagnostics']['collapsedTriangles'],0)
        proxy=json.loads((result/'regional-test.rf.json').read_text())['buildings'][0]
        self.assertAlmostEqual(proxy['roofM']-proxy['baseM'],10,places=2)
        self.assertEqual(proxy['id'],'solid-1')
        with self.assertRaisesRegex(ValueError,'approve-redistribution'):q.prepare(acquired,{})
        from unittest.mock import patch
        row['properties']={'datetime':'2024-01-01T00:00:00Z'};row['acquiredUtc']='2026-12-05T00:00:00Z'
        # Synthetic operation and reference service: prove recipe binding and
        # tolerance logic, never claim real reference service measurements.
        class Transform:
            def transform(self,x,y,z,errcheck=True):
                lon,lat=r.Transformer.from_crs(2056,4326,always_xy=True).transform(x,y)
                return lon,lat,z+49
        def tr(frame,crs,target):return Transform()
        def reference(source,get):
            return {'source':source,'wgs84':list(Transform().transform(*source))}
        with patch.object(q,'install_grid',return_value=self.base/'fake-grid'),patch.object(r.CanonicalFrame,'transformer',tr),patch.object(q,'reference_xyz',reference):
            report={};recipe=q.prepare(acquired,report,approve_redistribution=True)
            self.assertLess(report['maxReferenceErrorM'],1e-6)
            self.assertEqual(recipe['buildings'][0]['checkpointMethod'],'official-reframe-comparison')
            self.assertFalse(recipe['coverageConfirmed']);self.assertFalse(recipe['buildingReplacement'])
            self.assertEqual(len(recipe['buildings'][0]['checkpoints']),3)
            self.assertEqual(recipe['buildings'][0]['sha256'],row['sha256'])
        def bad_reference(source,get):
            ref=reference(source,get);ref['wgs84'][2]+=2;return ref
        with patch.object(q,'install_grid',return_value=self.base/'fake-grid'),patch.object(r.CanonicalFrame,'transformer',tr),patch.object(q,'reference_xyz',bad_reference):
            with self.assertRaisesRegex(ValueError,'differs from REFRAME'):q.prepare(acquired,{},approve_redistribution=True)
        row['sha256']='0'*64
        with self.assertRaisesRegex(ValueError,'SHA-256'):q.scan_buildings(acquired,{})

    def test_swiss_identity_replacement_requires_qualified_complete_source(self):
        import qualify_swiss_reference as q
        spec=dict(q.ADAPTER,dataset=q.DATASET,checkpointMethod='official-reframe-comparison',heightGridSha256=q.GRID_SHA256)
        ident='061893E0-94A0-4AC6-BCF9-89FB6F1BAE45'
        self.assertEqual(r.swiss_identity_rules([spec],['{'+ident.lower()+'}'],r.surface_report()),[ident])
        for bad in ([dict(spec,dataset='synthetic')],[dict(spec,idField='EGID')],[dict(spec,heightGridSha256='unknown')]):
            with self.assertRaises(ValueError):r.swiss_identity_rules(bad,[ident],r.surface_report())
        for ids in ([],[ident,ident.lower()],['invalid']):
            with self.assertRaises(ValueError):r.swiss_identity_rules([spec],ids,r.surface_report())
        with self.assertRaises(ValueError):r.swiss_identity_rules([spec],[ident],dict(r.surface_report(),collapsedTriangles=1))
        with self.assertRaisesRegex(ValueError,'qualified swissBUILDINGS3D'):
            r.build(dict(self.recipe,identityBuildingReplacement=True),self.base,self.base/'blocked-identities')

    def test_stream_controls_bounded_offline_candidates(self):
        import qualify_swiss_reference as q
        from unittest.mock import patch
        from shapely.geometry import box
        rows=[dict(uuid=f'building-{i:03}',egid=i,roofControlSource=[2650000.+i,1250000.+(i%3),410.]) for i in range(70)]
        class Transform:
            def transform(self,x,y,z,errcheck=True):
                lon,lat=r.Transformer.from_crs(2056,4326,always_xy=True).transform(x,y)
                return lon,lat,z+49
        with patch.object(q,'scan_buildings',return_value=({'item':'test-tile','sha256':'a'*64},box(2649990,1249990,2650100,1250010),rows)),patch.object(q,'install_grid',return_value=self.base/'fake-grid'),patch.object(r.CanonicalFrame,'transformer',return_value=Transform()):
            report={};q.streamed_controls({},report)
            controls=report['streamControls'];self.assertEqual(len(controls),64)
            self.assertEqual(len({c['featureId'] for c in controls}),64)
            self.assertEqual(controls[0]['featureProperty'],'UUID');self.assertEqual(controls[0]['sourceEllipsoidHeightM'],459)
            self.assertEqual(report['streamControlSource']['sha256'],'a'*64)
            again={};q.streamed_controls({},again);self.assertEqual(again['streamControls'],controls)

    def test_reframe_reference_chain_and_reject_wrong_position(self):
        import qualify_swiss_reference as q
        from urllib.parse import urlsplit,parse_qs
        calls=[]
        def get(url):
            calls.append(url);parts=urlsplit(url);params=parse_qs(parts.query)
            x,y,z=[float(params[k][0]) for k in ('easting','northing','altitude')]
            if parts.path.endswith('ln02tobessel'):
                return json.dumps(dict(easting=x,northing=y,altitude=z-1)).encode()
            self.assertEqual(z,399)
            return b'{"easting":"8.2","northing":"47.4","altitude":"449"}'
        ref=q.reference_xyz([2650000,1250000,400],get)
        self.assertEqual(ref['wgs84'],[8.2,47.4,449]);self.assertEqual(len(calls),2)
        self.assertEqual(len(ref['evidence']),2)
        with self.assertRaisesRegex(ValueError,'changed horizontal'):q.reference_xyz([2650000,1250000,400],lambda _:b'{"easting":1,"northing":2,"altitude":399}')

    def test_inspect_unknown_3d_schema_is_diagnostic_only(self):
        from fiona.model import GEOMETRY_TYPES
        code = 0x80000000
        original = dict(GEOMETRY_TYPES)
        class UnknownZLayer:
            crs_wkt = 'test CRS'
            @property
            def schema(self):
                return {'geometry': GEOMETRY_TYPES[code], 'properties': {'EGID': 'int'}}
            def __len__(self): return 12
        result = r.inspect_layer(UnknownZLayer(), 'buildings')
        self.assertEqual(result['geometry'], 'Unknown 3D')
        self.assertEqual(result['geometryTypeCode'], code)
        self.assertEqual(result['geometryStatus'], 'unclassified')
        self.assertEqual(result['fields'], {'EGID': 'int'})
        self.assertEqual(result['featureCount'], 12)
        self.assertEqual(GEOMETRY_TYPES, original)
        class FailingLayer(UnknownZLayer):
            @property
            def schema(self):
                if code not in GEOMETRY_TYPES: raise KeyError(code)
                raise ValueError('other schema error')
        with self.assertRaisesRegex(ValueError, 'other schema error'):
            r.inspect_layer(FailingLayer(), 'bad')
        self.assertEqual(GEOMETRY_TYPES, original)
        class OtherKey(UnknownZLayer):
            @property
            def schema(self): raise KeyError(12345)
        with self.assertRaises(KeyError): r.inspect_layer(OtherKey(), 'bad')
        self.assertEqual(GEOMETRY_TYPES, original)

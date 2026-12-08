/* Shared vertical reference primitives. Coordinates are lon/lat in degrees.
 * ETRS89 is treated as a WGS84 visualization approximation for the Swiss grid. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FPVVerticalReference=api;})(globalThis,function(){
    'use strict';
    const canonical = 'wgs84Ellipsoid';
    const supported = new Set([canonical,'ln02','lhn95','dhhn2016','egm96','egm2008','besselEllipsoid']);
    function transform(height, from, to, lon, lat, model) {
        if (![height,lon,lat].every(Number.isFinite)||Math.abs(lon)>180||Math.abs(lat)>90)
            throw Error('Invalid vertical coordinate');
        if (!supported.has(from)||!supported.has(to)) throw Error('Unknown or relative vertical reference');
        if (from===to) return height;
        const reference=from===canonical?to:from;
        if ((from!==canonical&&to!==canonical)||model?.reference!==reference||typeof model.offset!=='function')
            throw Error('Vertical transformation unavailable: '+from+' -> '+to);
        const correction=model.offset(lon,lat);
        if (!Number.isFinite(correction)) throw Error('Vertical transformation outside qualified grid coverage');
        const result=height+(to===canonical?correction:-correction);
        if (!Number.isFinite(result)) throw Error('Invalid transformed height');
        return result;
    }
    function fromAGL(ground, agl) {
        if (ground?.reference!==canonical||![ground.height,agl].every(Number.isFinite)||!Number.isFinite(ground.height+agl))
            throw Error('AGL requires canonical terrain at the same position');
        return ground.height+agl;
    }
    function swissHeightGrid(buffer) {
        const data = new DataView(buffer);
        const width = 559, height = 253;
        if (data.byteLength !== 40 + width * height * 4 ||
            data.getUint32(0, true) !== 0x4e4c4843 || data.getUint32(4, true) !== 0x01003230 ||
            data.getUint32(8, true) !== width || data.getUint32(12, true) !== height)
            throw Error('Invalid Swiss LN02 grid');
        const west = data.getFloat64(16, true), north = data.getFloat64(24, true), step = data.getFloat64(32, true);
        if (west !== 5.85 || north !== 47.85 || Math.abs(step - 1/120) > 1e-12)
            throw Error('Invalid Swiss LN02 grid extent');
        const east = west + (width - 1) * step, south = north - (height - 1) * step;
        const valid = n => Number.isFinite(n) && n > 40 && n < 60;
        const at = (x, y) => data.getFloat32(40 + (y * width + x) * 4, true);
        function offset(lon, lat) {
            if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < west || lon > east || lat < south || lat > north) return null;
            const x = (lon - west) / step, y = (north - lat) / step;
            const col = Math.min(width - 2, Math.floor(x)), row = Math.min(height - 2, Math.floor(y));
            const dx = x - col, dy = y - row;
            const a = at(col, row), b = at(col + 1, row), c = at(col, row + 1), d = at(col + 1, row + 1);
            if (![a,b,c,d].every(valid)) return null;
            return (a * (1-dx) + b * dx) * (1-dy) + (c * (1-dx) + d * dx) * dy;
        }
        function covers(rect) {
            const [w,s,e,n] = rect;
            if (![w,s,e,n].every(Number.isFinite) || w < west || e > east || s < south || n > north || w >= e || s >= n) return false;
            // Do not interpolate across nodata even if the tile corners are valid.
            const x0=Math.max(0,Math.floor((w-west)/step)), x1=Math.min(width-1,Math.ceil((e-west)/step));
            const y0=Math.max(0,Math.floor((north-n)/step)), y1=Math.min(height-1,Math.ceil((north-s)/step));
            for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)if(!valid(at(x,y)))return false;
            return true;
        }
        return Object.freeze({reference:"ln02", model:"CHGeo2004+HTRANS", offset,covers});
    }

    const providers=Object.freeze(Object.fromEntries(Object.entries({
        swissLiveTerrain:{horizontal:'global geodetic mesh',reference:'unverified',candidate:'ln02',status:'local-evidence-only'},
        swissLiveTerrainTest:{horizontal:'global geodetic mesh',reference:'unverified',qualifiedTileReference:canonical,sourceReference:'ln02',status:'experimental-covered-tiles-only'},
        swissOfflineTerrain:{horizontal:'WGS84',reference:canonical,sourceReference:'ln02',status:'prepared-package-contract'},
        swissTerrainRaster:{horizontal:'EPSG:2056',reference:'ln02',status:'source-metadata'},
        swissBuildings:{horizontal:'3D Tiles',reference:'unverified',status:'unqualified'},
        swissVegetation:{horizontal:'3D Tiles',reference:'unverified',status:'unqualified'},
        swissStructures:{horizontal:'3D Tiles',reference:'unverified',status:'unqualified'},
        bkgTerrain:{horizontal:'global geodetic mesh',reference:'unverified',candidate:'dhhn2016',status:'local-rf-experiment-only'},
        bkgBuildings:{horizontal:'3D Tiles',reference:'unverified',status:'unqualified'},
        swissObstacleAbsolute:{horizontal:'WGS84',reference:'ln02',status:'source-metadata'},
        swissBuildingDownload:{horizontal:'EPSG:2056',reference:'ln02',status:'qualified-recipe-required'},
        imagery:{horizontal:'provider-specific',reference:'notApplicable',status:'not-applicable'},
        importedSurvey:{horizontal:'WGS84/ECEF/ENU',reference:canonical,status:'validated-absolute-anchor-only'},
        legacyScenery:{horizontal:'local',reference:'unverified',status:'placement-specific'},
        syntheticInfrastructure:{horizontal:'WGS84',reference:'terrainRelative',status:'depends-on-terrain'},
        custom:{horizontal:'unverified',reference:'unverified',status:'unqualified'}
    }).map(([id,value])=>[id,Object.freeze({id,...value})])));
    function describe(id){return providers[id]??providers.custom;}
    return Object.freeze({canonical,transform,fromAGL,swissHeightGrid,providers,describe});
});

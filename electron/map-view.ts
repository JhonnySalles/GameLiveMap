import { BrowserWindow, WebContentsView, session, shell } from 'electron';
import * as path from 'path';
import { captureMainException, logDebug, logInfo, logWarn } from './logging/logger';

const TOP_BAR_HEIGHT = 48;

export interface MapEngineInfo {
  detected: boolean;
  engine: 'leaflet' | 'mapbox' | 'none';
  center?: { mapX: number; mapY: number };
  mapBounds?: {
    west: number;
    east: number;
    south: number;
    north: number;
    crsType?: string;
  };
  diagnostic?: string;
}

const EARLY_HOOK_SCRIPT = `
(function() {
  function claimMapbox(inst) {
    if (
      !inst ||
      typeof inst !== 'object' ||
      typeof inst.getCenter !== 'function' ||
      typeof inst.project !== 'function' ||
      typeof inst.unproject !== 'function' ||
      typeof inst.on !== 'function'
    ) {
      return false;
    }
    // Ignora HTMLElement (ex: JeanRopke window.map === #map)
    if (typeof Node !== 'undefined' && inst instanceof Node) return false;
    window.__glmMapboxMap = inst;
    return true;
  }

  function installCanvasContainerHook() {
    if (window.__glmCanvasHookInstalled) return;
    try {
      Object.defineProperty(Object.prototype, '_canvasContainer', {
        configurable: true,
        enumerable: false,
        get() { return undefined; },
        set(val) {
          Object.defineProperty(this, '_canvasContainer', {
            value: val,
            writable: true,
            enumerable: true,
            configurable: true
          });
          if (
            val &&
            val.classList &&
            (val.classList.contains('maplibregl-canvas-container') ||
              val.classList.contains('mapboxgl-canvas-container'))
          ) {
            if (claimMapbox(this)) {
              try { delete Object.prototype._canvasContainer; } catch (_) {}
              window.__glmCanvasHookInstalled = false;
            }
          }
        }
      });
      window.__glmCanvasHookInstalled = true;
    } catch (_) {}
  }

  // Preload pode ter setado __glmEarlyHook sem o hook ESM — completa o que faltar
  if (window.__glmEarlyHook) {
    if (!window.__glmMapboxMap) installCanvasContainerHook();
    return;
  }
  window.__glmEarlyHook = true;

  const origBind = Function.prototype.bind;
  function restoreBind() {
    if (Function.prototype.bind === hookedBind) {
      Function.prototype.bind = origBind;
    }
  }
  function hookedBind(thisArg) {
    if (thisArg && typeof thisArg === 'object') {
      try {
        if (
          typeof thisArg.getCenter === 'function' &&
          typeof thisArg.latLngToLayerPoint === 'function' &&
          typeof thisArg.layerPointToLatLng === 'function' &&
          typeof thisArg.getPanes === 'function' &&
          typeof thisArg.on === 'function'
        ) {
          window.__glmLeafletMap = thisArg;
          restoreBind();
        } else if (claimMapbox(thisArg)) {
          restoreBind();
        }
      } catch (_) {}
    }
    return origBind.apply(this, arguments);
  }
  Function.prototype.bind = hookedBind;

  // Captura MapLibre/Mapbox em bundles ES/Rolldown que usam arrow functions (sem .bind)
  installCanvasContainerHook();

  function hookLeaflet(L) {
    if (!L) return;
    if (typeof L.map === 'function' && !L.map.__glmFactoryHooked) {
      const origFactory = L.map;
      L.map = function(...args) {
        const m = origFactory.apply(this, args);
        if (m && typeof m.getCenter === 'function') {
          window.__glmLeafletMap = m;
          restoreAll();
        }
        return m;
      };
      L.map.__glmFactoryHooked = true;
    }
    if (!L.Map || L.Map.prototype.__glmProtoHooked) return;
    const origInit = L.Map.prototype.initialize;
    L.Map.prototype.initialize = function(...args) {
      const res = origInit.apply(this, args);
      window.__glmLeafletMap = this;
      restoreAll();
      return res;
    };
    ['setView', 'addLayer', 'on', 'fire', 'invalidateSize'].forEach((method) => {
      const orig = L.Map.prototype[method];
      if (typeof orig === 'function') {
        L.Map.prototype[method] = function(...args) {
          if (
            !window.__glmLeafletMap &&
            this &&
            typeof this.getCenter === 'function' &&
            typeof this.getPanes === 'function'
          ) {
            window.__glmLeafletMap = this;
            restoreAll();
          }
          return orig.apply(this, args);
        };
      }
    });
    L.Map.prototype.__glmProtoHooked = true;
  }

  const origClassListAdd = DOMTokenList.prototype.add;
  const classNameDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'className');
  let leafletTimer = null;
  function restoreAll() {
    restoreBind();
    if (DOMTokenList.prototype.add === hookedClassListAdd) {
      DOMTokenList.prototype.add = origClassListAdd;
    }
    if (classNameDesc) {
      try { Object.defineProperty(Element.prototype, 'className', classNameDesc); } catch (_) {}
    }
    if (leafletTimer) {
      clearInterval(leafletTimer);
      leafletTimer = null;
    }
    // Só remove o hook ESM depois de capturar a instância MapLibre/Mapbox
    if (window.__glmMapboxMap || window.__glmLeafletMap) {
      try { delete Object.prototype._canvasContainer; } catch (_) {}
      window.__glmCanvasHookInstalled = false;
    }
  }
  function hookedClassListAdd() {
    for (let i = 0; i < arguments.length; i++) {
      if (arguments[i] === 'leaflet-container' && window.L) {
        hookLeaflet(window.L);
        break;
      }
    }
    return origClassListAdd.apply(this, arguments);
  }
  DOMTokenList.prototype.add = hookedClassListAdd;

  if (classNameDesc && classNameDesc.set) {
    try {
      Object.defineProperty(Element.prototype, 'className', {
        configurable: true,
        enumerable: classNameDesc.enumerable,
        get: classNameDesc.get,
        set(val) {
          if (typeof val === 'string' && val.indexOf('leaflet-container') !== -1 && window.L) {
            hookLeaflet(window.L);
          }
          return classNameDesc.set.call(this, val);
        }
      });
    } catch (_) {}
  }

  leafletTimer = setInterval(function() {
    if (window.L && (window.L.Map || window.L.map)) {
      hookLeaflet(window.L);
      if (window.__glmLeafletMap) {
        restoreAll();
      }
    }
  }, 5);
  setTimeout(function() {
    if (leafletTimer) {
      clearInterval(leafletTimer);
      leafletTimer = null;
    }
    // JeanRopke SPA pode criar o mapa tarde — só limpa o hook se já capturou
    if (window.__glmMapboxMap || window.__glmLeafletMap) {
      try { delete Object.prototype._canvasContainer; } catch (_) {}
      window.__glmCanvasHookInstalled = false;
    }
  }, 60000);
  function watchLeaflet(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (obj.Map) { hookLeaflet(obj); return; }
    try {
      let m;
      Object.defineProperty(obj, 'Map', {
        configurable: true, enumerable: true,
        get() { return m; },
        set(v) { m = v; hookLeaflet(obj); }
      });
    } catch (_) {}
  }
  let cL = window.L;
  if (cL) watchLeaflet(cL);
  try {
    Object.defineProperty(window, 'L', {
      configurable: true, enumerable: true,
      get() { return cL; },
      set(v) { cL = v; watchLeaflet(v); }
    });
  } catch (_) {}
  function hookMb(lib) {
    if (!lib || !lib.Map || lib.Map.__glmHooked) return;
    const Orig = lib.Map;
    lib.Map = new Proxy(Orig, {
      construct(t, a, nt) {
        const inst = Reflect.construct(t, a, nt);
        claimMapbox(inst);
        restoreBind();
        return inst;
      }
    });
    lib.Map.__glmHooked = true;
  }
  function watchMb(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (obj.Map) { hookMb(obj); return; }
    try {
      let m;
      Object.defineProperty(obj, 'Map', {
        configurable: true, enumerable: true,
        get() { return m; },
        set(v) { m = v; hookMb(obj); }
      });
    } catch (_) {}
  }
  ['mapboxgl', 'maplibregl'].forEach((p) => {
    let c = window[p];
    if (c) watchMb(c);
    try {
      Object.defineProperty(window, p, {
        configurable: true, enumerable: true,
        get() { return c; },
        set(v) { c = v; watchMb(v); }
      });
    } catch (_) {}
  });
})();
`;

const PAGE_BRIDGE_SCRIPT = `
(function() {
  const BRIDGE_VERSION = 10;
  if (window.__glmApi && window.__glmApi.__version === BRIDGE_VERSION) return;

  let inheritedState = null;
  if (window.__glmApi && typeof window.__glmApi.__dispose === 'function') {
    try {
      inheritedState = window.__glmApi.__dispose() || null;
    } catch (_) {}
  }

  let leafletMap = null;
  let leafletMarker = null;
  let leafletCustomEl = null;
  let leafletCustomImg = null;
  let leafletCustomLatLng = null;

  let mapboxMap = null;
  let mapboxMarker = null;
  let mapboxImgEl = null;
  let mapboxCustomEl = null;
  let mapboxCustomImg = null;
  let mapboxCustomLngLat = null;

  let lastPos = (inheritedState && inheritedState.lastPos) || null;
  let currentIconDataUrl = (inheritedState && inheritedState.currentIconDataUrl) || '';
  let currentAnchorBottom = !!(inheritedState && inheritedState.currentAnchorBottom);
  let isMarkerDragging = false;
  let lastLeafletAnchorKey = '';
  let lastMapboxAnchorKey = '';

  let leafletRadiusEl = null;
  let mapboxRadiusEl = null;
  let proximityRadiusVisible = !!(inheritedState && inheritedState.proximityRadiusVisible);
  let proximityRadiusDistance =
    (inheritedState && Number(inheritedState.proximityRadiusDistance)) || 120;
  let proximityDeltaMapX = (inheritedState && Number(inheritedState.proximityDeltaMapX)) || 0;
  let proximityDeltaMapY = (inheritedState && Number(inheritedState.proximityDeltaMapY)) || 0;
  let proximityFallbackZoomRef = null;
  let proximityActiveColor = (inheritedState && inheritedState.proximityActiveColor) || '';
  let lastRenderedDiameterPx = 0;

  let keepIconVisibleEnabled = !!(inheritedState && inheritedState.keepIconVisibleEnabled);
  let autoPanStartedAt = 0;
  let autoPanBusyUntil = 0;
  let activeAutoPanTarget = null;
  let postPanVerifyTimer = null;
  let autoPanWatchTimer = null;
  let userMapInteractUntil = 0;
  let userDragStartedAt = 0;
  let isUserDraggingMap = false;
  let isProgrammaticAutoPan = false;
  let lastAutoPanAttempt = null;
  let windowListenersBound = false;

  const colorNormCache = new Map();
  const spriteColorCache = new Map();
  let colorProbeCtx = null;
  let recheckTimer = null;
  let cachedMapDataKey = '';
  let cachedMapDataIndex = null;
  let savedBulkUnmarkView = null;

  const IGNORED_GENERIC_LABELS = new Set([
    'marcacao proxima',
    'marcação próxima',
    'evento proximo',
    'evento próximo',
    'zoom in',
    'zoom out',
    'close',
    'fechar',
    'jogador',
    'jogador (arraste para ajustar)',
    'my markers',
    'add marker',
    'add marker here',
    'map',
    'marker',
    'markers',
    'points',
    'symbols',
    'locations',
    'icons'
  ]);

  function sanitizeMarkerLabel(raw) {
    if (raw === undefined || raw === null) return null;
    const cleaned = String(raw).replace(/<[^>]*>/g, ' ').replace(/_/g, ' ').replace(/\\s+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) return null;
    if (/^\\d+$/.test(cleaned)) return null;
    if (/^m\\.[a-z0-9_]+\\.[0-9a-f]{6,}$/i.test(cleaned)) return null;
    if (/^g\\.[a-z0-9_]+\\.[0-9a-f]{6,}$/i.test(cleaned)) return null;
    if (IGNORED_GENERIC_LABELS.has(cleaned.toLowerCase())) return null;
    return cleaned.slice(0, 80);
  }

  let cachedReduxStore = null;

  function extractReduxStoreFromFiber(node) {
    if (!node || typeof node !== 'object') return null;
    const props = node.memoizedProps || node.pendingProps;
    if (props && props.store && typeof props.store.getState === 'function') {
      return props.store;
    }
    if (props && props.value && props.value.store && typeof props.value.store.getState === 'function') {
      return props.value.store;
    }
    const ms = node.memoizedState;
    if (ms && ms.store && typeof ms.store.getState === 'function') {
      return ms.store;
    }
    return null;
  }

  function getStoreStateSafe() {
    try {
      if (window.store && typeof window.store.getState === 'function') {
        return window.store.getState() || null;
      }
      if (cachedReduxStore && typeof cachedReduxStore.getState === 'function') {
        return cachedReduxStore.getState() || null;
      }
      const roots = [
        document.getElementById('root'),
        document.getElementById('app'),
        document.getElementById('map'),
        document.querySelector('.map-container'),
        document.body && document.body.firstElementChild
      ];
      for (let r = 0; r < roots.length; r++) {
        const el = roots[r];
        if (!el) continue;
        const keys = Object.keys(el);
        for (let i = 0; i < keys.length; i++) {
          if (
            keys[i].startsWith('__reactContainer$') ||
            keys[i].startsWith('__reactFiber$') ||
            keys[i].startsWith('__reactInternalInstance$')
          ) {
            const startFiber = el[keys[i]];
            // Caminha para cima (.return) caso tenha iniciado abaixo do Provider
            let up = startFiber;
            for (let u = 0; up && u < 40; u++, up = up.return) {
              const foundUp = extractReduxStoreFromFiber(up);
              if (foundUp) {
                cachedReduxStore = foundUp;
                return foundUp.getState() || null;
              }
            }
            const queue = [startFiber];
            const visited = new Set();
            let steps = 0;
            while (queue.length > 0 && steps < 900) {
              steps++;
              const node = queue.shift();
              if (!node || typeof node !== 'object' || visited.has(node)) continue;
              visited.add(node);
              const found = extractReduxStoreFromFiber(node);
              if (found) {
                cachedReduxStore = found;
                return found.getState() || null;
              }
              if (node.child) queue.push(node.child);
              if (node.sibling) queue.push(node.sibling);
            }
          }
        }
      }
    } catch (_) {}
    return null;
  }

  function collectLocationsInto(rawSrc, locById, locList) {
    if (!rawSrc) return;
    const items = Array.isArray(rawSrc)
      ? rawSrc
      : typeof rawSrc === 'object'
        ? Object.values(rawSrc)
        : [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      let idKey = null;
      if (item.id !== undefined && item.id !== null) {
        idKey = String(item.id);
        if (locById.has(idKey)) continue;
        locById.set(idKey, item);
      }
      let lat = Number(item.latitude ?? item.lat);
      let lng = Number(item.longitude ?? item.lng);
      if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && item.geometry && Array.isArray(item.geometry.coordinates)) {
        lng = Number(item.geometry.coordinates[0]);
        lat = Number(item.geometry.coordinates[1]);
      }
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        locList.push({ lat: lat, lng: lng, loc: item, id: idKey });
      }
    }
  }

  function getMapDataIndex() {
    try {
      const md = window.mapData && typeof window.mapData === 'object' ? window.mapData : null;
      const st = getStoreStateSafe();
      const stMap = st && st.map && typeof st.map === 'object' ? st.map : null;
      const manifest =
        window.iconManifest && typeof window.iconManifest === 'object' ? window.iconManifest : null;
      if (!md && !stMap && !manifest) return null;

      const mdLocs = md && md.locations;
      const stLocs = stMap && (stMap.locations || stMap.locationsById);
      const mdLen = Array.isArray(mdLocs)
        ? mdLocs.length
        : mdLocs && typeof mdLocs === 'object'
          ? Object.keys(mdLocs).length
          : 0;
      const stLen = Array.isArray(stLocs)
        ? stLocs.length
        : stLocs && typeof stLocs === 'object'
          ? Object.keys(stLocs).length
          : 0;
      const cacheKey = String(mdLen) + ':' + String(stLen) + ':' + (manifest ? '1' : '0');
      if (cachedMapDataIndex && cachedMapDataKey === cacheKey) {
        return cachedMapDataIndex;
      }

      const locById = new Map();
      const locList = [];
      collectLocationsInto(stLocs, locById, locList);
      if (stMap && stMap.locationsById && stMap.locationsById !== stLocs) {
        collectLocationsInto(stMap.locationsById, locById, locList);
      }
      collectLocationsInto(mdLocs, locById, locList);

      const groupById = new Map();
      const groupSources = [
        stMap && stMap.groupsById,
        stMap && stMap.groups,
        md && md.groups
      ];
      for (let s = 0; s < groupSources.length; s++) {
        const gSrc = groupSources[s];
        if (!gSrc) continue;
        const gList = Array.isArray(gSrc) ? gSrc : typeof gSrc === 'object' ? Object.values(gSrc) : [];
        for (let i = 0; i < gList.length; i++) {
          const g = gList[i];
          if (g && typeof g === 'object' && g.id !== undefined && g.id !== null) {
            const gKey = String(g.id);
            if (!groupById.has(gKey)) groupById.set(gKey, g);
          }
        }
      }

      const catById = new Map();
      const catSources = [
        stMap && stMap.categoriesById,
        stMap && stMap.categories,
        md && md.categories
      ];
      for (let s = 0; s < catSources.length; s++) {
        const cSrc = catSources[s];
        if (!cSrc) continue;
        if (Array.isArray(cSrc)) {
          for (let i = 0; i < cSrc.length; i++) {
            const c = cSrc[i];
            if (c && typeof c === 'object' && c.id !== undefined && c.id !== null) {
              const cKey = String(c.id);
              if (!catById.has(cKey)) catById.set(cKey, c);
            }
          }
        } else if (typeof cSrc === 'object') {
          const entries = Object.entries(cSrc);
          for (let i = 0; i < entries.length; i++) {
            const k = entries[i][0];
            const c = entries[i][1];
            if (c && typeof c === 'object') {
              const cKey = String(c.id ?? k);
              if (!catById.has(cKey)) catById.set(cKey, c);
            }
          }
        }
      }
      // Também extrai categorias aninhadas dentro de md.groups
      if (md && Array.isArray(md.groups)) {
        for (let i = 0; i < md.groups.length; i++) {
          const g = md.groups[i];
          if (g && Array.isArray(g.categories)) {
            for (let j = 0; j < g.categories.length; j++) {
              const c = g.categories[j];
              if (c && c.id !== undefined && c.id !== null) {
                const cKey = String(c.id);
                if (!catById.has(cKey)) catById.set(cKey, c);
              }
            }
          }
        }
      }

      const spriteToCatId = new Map();
      const spriteSpecs = new Map();
      if (manifest) {
        if (manifest.markers && typeof manifest.markers === 'object') {
          const mEntries = Object.entries(manifest.markers);
          for (let i = 0; i < mEntries.length; i++) {
            const mKey = mEntries[i][0];
            const mVal = mEntries[i][1];
            if (mVal && typeof mVal === 'object') {
              const ratio = Number(mVal.ratio) > 0 ? Number(mVal.ratio) : 1;
              const cssW = (Number(mVal.w) || 32) / ratio;
              const cssH = (Number(mVal.h) || 44) / ratio;
              spriteSpecs.set(mKey, {
                width: cssW,
                height: cssH,
                anchor: mVal.anchor || 'bottom'
              });
            }
          }
        }
        if (manifest.categories && typeof manifest.categories === 'object') {
          const mcEntries = Object.entries(manifest.categories);
          for (let i = 0; i < mcEntries.length; i++) {
            const cId = String(mcEntries[i][0]);
            const mcVal = mcEntries[i][1];
            if (mcVal && typeof mcVal === 'object') {
              if (mcVal.marker) spriteToCatId.set(String(mcVal.marker), cId);
              if (mcVal.glyph) spriteToCatId.set(String(mcVal.glyph), cId);
              if (mcVal.icon) spriteToCatId.set(String(mcVal.icon), cId);
            }
          }
        }
      }

      cachedMapDataKey = cacheKey;
      cachedMapDataIndex = {
        md: md,
        locById: locById,
        locList: locList,
        catById: catById,
        groupById: groupById,
        spriteToCatId: spriteToCatId,
        spriteSpecs: spriteSpecs
      };
      return cachedMapDataIndex;
    } catch (_) {
      return null;
    }
  }

  function isCategoryCurrentlyVisible(catId, idx) {
    if (catId === undefined || catId === null) return true;
    const key = String(catId);
    try {
      const btn = document.getElementById('category-item-' + key);
      if (btn && btn.classList) {
        if (btn.classList.contains('category-visible') || btn.classList.contains('active')) return true;
        if (btn.classList.contains('category-item')) return false;
      }
      const st = getStoreStateSafe();
      const stMap = st && st.map;
      if (stMap) {
        const visMap = stMap.visibleCategories || stMap.categoryVisibility;
        if (visMap) {
          if (Array.isArray(visMap)) return visMap.some((x) => String(x) === key);
          if (typeof visMap === 'object' && key in visMap) return !!visMap[key];
        }
        if (stMap.categoriesById && stMap.categoriesById[key] && 'visible' in stMap.categoriesById[key]) {
          return !!stMap.categoriesById[key].visible;
        }
      }
      if (idx && idx.catById && idx.catById.has(key)) {
        const cat = idx.catById.get(key);
        if (cat && 'visible' in cat && cat.visible === false) return false;
      }
    } catch (_) {}
    return true;
  }

  function isFoundInCollection(src, locId, key) {
    if (!src) return false;
    if (src instanceof Set) {
      return src.has(locId) || src.has(key) || src.has(Number(key));
    }
    if (Array.isArray(src)) {
      return src.some((x) => {
        if (x && typeof x === 'object') {
          if (String(x.id ?? x.location_id ?? x.locationId) !== key) return false;
          if ('found' in x) return Boolean(x.found);
          if ('completed' in x) return Boolean(x.completed);
          return true;
        }
        return String(x) === key;
      });
    }
    if (typeof src === 'object') {
      const val = src[key];
      if (val === undefined || val === null || val === false || val === 0) return false;
      if (typeof val === 'object') {
        if ('found' in val) return Boolean(val.found);
        if ('completed' in val) return Boolean(val.completed);
      }
      return true;
    }
    return false;
  }

  function removeIdFromFallbackCollection(src, locId, key) {
    if (!src) return;
    if (src instanceof Set) {
      src.delete(locId);
      src.delete(key);
      src.delete(Number(key));
    } else if (Array.isArray(src)) {
      for (let i = src.length - 1; i >= 0; i--) {
        const x = src[i];
        const match =
          x && typeof x === 'object'
            ? String(x.id ?? x.location_id ?? x.locationId) === key
            : String(x) === key;
        if (match) src.splice(i, 1);
      }
    } else if (typeof src === 'object') {
      if (key in src) {
        delete src[key];
      }
    }
  }

  function syncFallbackUnmarkedState(locId) {
    if (locId === undefined || locId === null) return;
    const key = String(locId);
    try {
      const md = window.mapData && typeof window.mapData === 'object' ? window.mapData : null;
      const fallbackCollections = [
        window.user && window.user.locations,
        window.user && window.user.foundLocations,
        window.user && window.user.found_locations,
        window.userData && window.userData.locations,
        window.userData && window.userData.foundLocations,
        window.userData && window.userData.found_locations,
        md && md.foundLocations,
        md && md.found_locations,
        md && md.user && md.user.foundLocations,
        md && md.user && md.user.locations
      ];
      for (let i = 0; i < fallbackCollections.length; i++) {
        removeIdFromFallbackCollection(fallbackCollections[i], locId, key);
      }
      if (cachedMapDataIndex && cachedMapDataIndex.locById && cachedMapDataIndex.locById.has(key)) {
        const loc = cachedMapDataIndex.locById.get(key);
        if (loc && typeof loc === 'object') {
          if ('found' in loc) loc.found = false;
          if ('completed' in loc) loc.completed = false;
        }
      }
    } catch (_) {}
  }

  function isLocationMarkedFound(md, locId, locObj) {
    if (locId === undefined || locId === null) return false;
    const key = String(locId);
    try {
      const st = getStoreStateSafe();
      if (st) {
        const stMapLoc =
          st.map && st.map.locationsById && typeof st.map.locationsById === 'object'
            ? st.map.locationsById[key]
            : null;
        if (stMapLoc && typeof stMapLoc === 'object' && (stMapLoc.found === true || stMapLoc.completed === true)) {
          return true;
        }

        const reduxCandidates = [
          st.user && st.user.foundLocations,
          st.user && st.user.found_locations,
          st.user && st.user.locations,
          st.user && st.user.found,
          st.map && st.map.foundLocations,
          st.map && st.map.found_locations,
          st.userLocations,
          st.user_locations
        ].filter(Boolean);

        if (reduxCandidates.length > 0) {
          for (let i = 0; i < reduxCandidates.length; i++) {
            if (isFoundInCollection(reduxCandidates[i], locId, key)) {
              return true;
            }
          }
          // Redux ao vivo presente: nao cai nos globais SSR estaticos (window.user / md)
          return false;
        }

        if (stMapLoc && typeof stMapLoc === 'object' && ('found' in stMapLoc || 'completed' in stMapLoc)) {
          return Boolean(stMapLoc.found || stMapLoc.completed);
        }
      }

      if (locObj && typeof locObj === 'object' && (locObj.found === true || locObj.completed === true)) {
        return true;
      }

      const fallbackCandidates = [
        window.user && (window.user.locations || window.user.foundLocations || window.user.found_locations),
        window.userData && (window.userData.locations || window.userData.foundLocations || window.userData.found_locations),
        md && md.foundLocations,
        md && md.found_locations,
        md && md.user && (md.user.foundLocations || md.user.locations)
      ];
      for (let i = 0; i < fallbackCandidates.length; i++) {
        if (isFoundInCollection(fallbackCandidates[i], locId, key)) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function resolveCategoryColor(cat, idx) {
    if (!cat || typeof cat !== 'object') return null;
    const direct = cat.color || cat.hex_color || cat.icon_color || cat.circle_color || null;
    if (direct) return direct;
    if (idx && idx.groupById && cat.group_id !== undefined && cat.group_id !== null) {
      const grp = idx.groupById.get(String(cat.group_id));
      if (grp && (grp.color || grp.hex_color || grp.icon_color)) {
        return grp.color || grp.hex_color || grp.icon_color;
      }
    }
    return null;
  }

  function resolvePinHeadOffsetPx(idx, catId, spriteId, engine) {
    if (idx && idx.spriteSpecs) {
      if (spriteId && idx.spriteSpecs.has(String(spriteId))) {
        const spec = idx.spriteSpecs.get(String(spriteId));
        return spec.anchor === 'bottom' ? Math.round(spec.height * 0.58) : 0;
      }
      if (catId !== undefined && catId !== null && window.iconManifest && window.iconManifest.categories) {
        const mc = window.iconManifest.categories[String(catId)];
        if (mc && mc.marker && idx.spriteSpecs.has(String(mc.marker))) {
          const spec = idx.spriteSpecs.get(String(mc.marker));
          return spec.anchor === 'bottom' ? Math.round(spec.height * 0.58) : 0;
        }
      }
      if (idx.spriteSpecs.size > 0) {
        return 25;
      }
    }
    return engine === 'leaflet' ? 22 : 0;
  }

  function scheduleProximityRecheck() {
    if (!proximityRadiusVisible || !lastPos || isMarkerDragging) return;
    if (recheckTimer) clearTimeout(recheckTimer);
    recheckTimer = setTimeout(function() {
      recheckTimer = null;
      if (proximityRadiusVisible && lastPos && !isMarkerDragging) {
        window.postMessage({ source: 'glm-page', type: 'proximity-recheck' }, '*');
      }
    }, 180);
  }

  function onWindowResize() {
    syncEmbeddedRadiusElements();
    scheduleProximityRecheck();
    if (keepIconVisibleEnabled && lastPos && !isMarkerDragging && !isUserDraggingMap) {
      const det = detectMapEngine();
      if (det) ensureMarkerVisibleIfNeeded(det, lastPos, false);
    }
  }

  function onDocumentClickRecheck() {
    if (proximityRadiusVisible && lastPos) {
      scheduleProximityRecheck();
    }
  }

  function ensureMapRecheckBound(map) {
    if (!map || map.__glmRecheckBound || typeof map.on !== 'function') return;
    map.__glmRecheckBound = true;
    try { map.on('zoom', syncEmbeddedRadiusElements); } catch (_) {}
    try { map.on('move', syncEmbeddedRadiusElements); } catch (_) {}
    try { map.on('viewreset', syncEmbeddedRadiusElements); } catch (_) {}
    try {
      map.on('zoomend', function() {
        syncEmbeddedRadiusElements();
        scheduleProximityRecheck();
      });
    } catch (_) {}
    try {
      map.on('moveend', function() {
        syncEmbeddedRadiusElements();
        scheduleProximityRecheck();
      });
    } catch (_) {}
  }

  function releaseUserMapDrag() {
    if (isUserDraggingMap) {
      isUserDraggingMap = false;
      userDragStartedAt = 0;
      userMapInteractUntil = Date.now() + 850;
      lastAutoPanAttempt = null;
      activeAutoPanTarget = null;
    }
  }

  function ensureGlobalBridgeListeners() {
    if (!windowListenersBound) {
      windowListenersBound = true;
      window.addEventListener('pointerup', releaseUserMapDrag, true);
      window.addEventListener('mouseup', releaseUserMapDrag, true);
      window.addEventListener('pointercancel', releaseUserMapDrag, true);
      window.addEventListener('blur', releaseUserMapDrag);
      window.addEventListener('resize', onWindowResize);
      document.addEventListener('click', onDocumentClickRecheck, true);
    }
    if (!autoPanWatchTimer) {
      autoPanWatchTimer = setInterval(function() {
        if (!keepIconVisibleEnabled || isMarkerDragging || isUserDraggingMap) return;
        const det = detectMapEngine();
        if (!det || !det.map) return;
        ensureAutoPanInteractBound(det.map);
        if (!lastPos) return;
        ensureMarkerVisibleIfNeeded(det, lastPos, false);
      }, 220);
    }
  }

  function ensureAutoPanInteractBound(map) {
    ensureGlobalBridgeListeners();
    if (!map || map.__glmAutoPanBoundV5 || typeof map.on !== 'function') return;
    map.__glmAutoPanBoundV5 = true;
    try {
      map.on('dragstart', function() {
        if (!isProgrammaticAutoPan && !isMarkerDragging) {
          isUserDraggingMap = true;
          userDragStartedAt = Date.now();
          userMapInteractUntil = Date.now() + 4000;
          lastAutoPanAttempt = null;
          activeAutoPanTarget = null;
        }
      });
      map.on('dragend', function() {
        isUserDraggingMap = false;
        userDragStartedAt = 0;
        userMapInteractUntil = Date.now() + 850;
        lastAutoPanAttempt = null;
        activeAutoPanTarget = null;
      });
      map.on('zoomstart', function() {
        if (!isProgrammaticAutoPan) {
          userMapInteractUntil = Date.now() + 650;
          lastAutoPanAttempt = null;
          activeAutoPanTarget = null;
        }
      });
      map.on('zoomend', function() {
        if (!isProgrammaticAutoPan) {
          userMapInteractUntil = Date.now() + 650;
          lastAutoPanAttempt = null;
          activeAutoPanTarget = null;
        }
      });
    } catch (_) {}
  }

  function computeUnobstructedMapBox(rect) {
    const winW = window.innerWidth || rect.width;
    const winH = window.innerHeight || rect.height;
    let visLeft = Math.max(0, -rect.left);
    let visTop = Math.max(0, -rect.top);
    let visRight = Math.min(rect.width, winW - rect.left);
    let visBottom = Math.min(rect.height, winH - rect.top);

    try {
      const overlays = document.querySelectorAll(
        '#header, nav.fixed-top, #left-sidebar, #right-sidebar, #sidebar, aside.sidebar, #checklist-sidebar, #blobby-overlay, .pgStickyFooter'
      );
      for (let i = 0; i < overlays.length; i++) {
        const ov = overlays[i];
        // MapGenie: .closed | JeanRopke: menu recolhido / fora da área útil
        if (
          !ov ||
          (ov.classList &&
            (ov.classList.contains('closed') ||
              ov.classList.contains('menu-closed') ||
              ov.classList.contains('is-closed')))
        ) {
          continue;
        }
        const cs = getComputedStyle(ov);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) {
          continue;
        }
        const or = ov.getBoundingClientRect();
        if (or.width < 24 || or.height < 24) continue;
        const oL = or.left - rect.left;
        const oT = or.top - rect.top;
        const oR = or.right - rect.left;
        const oB = or.bottom - rect.top;

        // Barra fixa superior
        if (oT <= visTop + 12 && oB > visTop && or.height < rect.height * 0.28 && or.width > rect.width * 0.45) {
          if (visBottom - oB > 160) visTop = Math.max(visTop, oB);
        }
        // Rodapé fixo / banner inferior do site
        if (oB >= visBottom - 12 && oT < visBottom && or.height < rect.height * 0.28 && or.width > rect.width * 0.35) {
          if (oT - visTop > 160) visBottom = Math.min(visBottom, oT);
        }
        // Sidebar esquerda aberta sobre o mapa
        if (oL <= visLeft + 12 && oR > visLeft && or.width < rect.width * 0.65 && or.height > rect.height * 0.45) {
          if (visRight - oR > 160) visLeft = Math.max(visLeft, oR);
        }
        // Sidebar direita aberta sobre o mapa
        if (oR >= visRight - 12 && oL < visRight && or.width < rect.width * 0.65 && or.height > rect.height * 0.45) {
          if (oL - visLeft > 160) visRight = Math.min(visRight, oL);
        }
      }
    } catch (_) {}

    return { visLeft: visLeft, visTop: visTop, visRight: visRight, visBottom: visBottom };
  }

  function easeOutQuad(t) {
    return 1 - (1 - t) * (1 - t);
  }

  /**
   * Resolve o viewport da câmera no mesmo espaço de map.project() / latLngToContainerPoint.
   * No MapGenie (MapLibre) o .maplibregl-canvas-container tem clientHeight=0 — nunca usá-lo.
   */
  function resolveCameraViewport(detected, map) {
    if (detected.engine === 'leaflet') {
      const container =
        (typeof map.getContainer === 'function' && map.getContainer()) ||
        document.querySelector('.leaflet-container');
      if (!container) return null;
      const rect = container.getBoundingClientRect();
      if (!(rect.width > 120 && rect.height > 120)) return null;
      const camW = container.clientWidth > 0 ? container.clientWidth : rect.width;
      const camH = container.clientHeight > 0 ? container.clientHeight : rect.height;
      if (!(camW > 120 && camH > 120)) return null;
      return { container: container, rect: rect, camW: camW, camH: camH };
    }

    let container =
      (typeof map.getContainer === 'function' && map.getContainer()) ||
      document.querySelector('.maplibregl-map, .mapboxgl-map');
    // Ignorar canvas-container de altura 0 (MapGenie / MapLibre)
    if (
      container &&
      container.classList &&
      (container.classList.contains('maplibregl-canvas-container') ||
        container.classList.contains('mapboxgl-canvas-container')) &&
      container.clientHeight < 120
    ) {
      container =
        document.querySelector('.maplibregl-map, .mapboxgl-map') ||
        (typeof map.getContainer === 'function' ? map.getContainer() : null);
    }

    let camW = 0;
    let camH = 0;
    try {
      if (typeof map._containerDimensions === 'function') {
        const dims = map._containerDimensions();
        if (dims && dims.length >= 2) {
          camW = Number(dims[0]) || 0;
          camH = Number(dims[1]) || 0;
        }
      }
    } catch (_) {}

    if (!(camW > 120 && camH > 120)) {
      try {
        const canvas = typeof map.getCanvas === 'function' ? map.getCanvas() : null;
        if (canvas) {
          const dpr = window.devicePixelRatio || 1;
          camW = canvas.clientWidth || canvas.width / dpr || 0;
          camH = canvas.clientHeight || canvas.height / dpr || 0;
        }
      } catch (_) {}
    }

    if (!(camW > 120 && camH > 120) && container) {
      camW = container.clientWidth || 0;
      camH = container.clientHeight || 0;
    }

    // Se o DOM do mapa diverge das dimensões da câmera, força resize (WebContentsView / layout tardio)
    if (container && typeof map.resize === 'function') {
      const contW = container.clientWidth || 0;
      const contH = container.clientHeight || 0;
      if (
        contW > 120 &&
        contH > 120 &&
        camW > 120 &&
        camH > 120 &&
        (Math.abs(contW - camW) > 2 || Math.abs(contH - camH) > 2)
      ) {
        try {
          map.resize();
          if (typeof map._containerDimensions === 'function') {
            const dims2 = map._containerDimensions();
            if (dims2 && dims2.length >= 2) {
              camW = Number(dims2[0]) || camW;
              camH = Number(dims2[1]) || camH;
            }
          } else {
            camW = contW;
            camH = contH;
          }
        } catch (_) {}
      }
    }

    if (!(camW > 120 && camH > 120)) return null;

    let rect = null;
    try {
      if (container) rect = container.getBoundingClientRect();
      if (!rect || !(rect.width > 120 && rect.height > 120)) {
        const canvas = typeof map.getCanvas === 'function' ? map.getCanvas() : null;
        if (canvas) {
          rect = canvas.getBoundingClientRect();
          if (!container) container = canvas;
        }
      }
    } catch (_) {}
    if (!rect || !(rect.width > 120 && rect.height > 120)) {
      rect = { left: 0, top: 0, width: camW, height: camH, right: camW, bottom: camH };
    }

    return { container: container, rect: rect, camW: camW, camH: camH };
  }

  function jumpCameraTo(detected, map, lng, lat) {
    try {
      if (detected.engine === 'leaflet') {
        if (typeof map.setView === 'function') {
          map.setView([lat, lng], map.getZoom(), { animate: false });
          return true;
        }
      } else if (typeof map.jumpTo === 'function') {
        map.jumpTo({ center: [lng, lat] });
        return true;
      } else if (typeof map.setCenter === 'function') {
        map.setCenter([lng, lat]);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function ensureMarkerVisibleIfNeeded(detected, pos, forceImmediate) {
    if (!keepIconVisibleEnabled || !detected || !detected.map || !pos || isMarkerDragging) return;
    const map = detected.map;
    ensureAutoPanInteractBound(map);

    const now = Date.now();
    if (isUserDraggingMap) {
      if (now - userDragStartedAt > 4000) {
        isUserDraggingMap = false;
        userDragStartedAt = 0;
      } else if (!forceImmediate) {
        return;
      }
    }
    if (!forceImmediate && now < userMapInteractUntil) return;

    let pt = null;
    try {
      if (detected.engine === 'leaflet') {
        pt = map.latLngToContainerPoint([pos.mapY, pos.mapX]);
      } else {
        pt = map.project([pos.mapX, pos.mapY]);
      }
    } catch (_) {
      return;
    }
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;

    const viewport = resolveCameraViewport(detected, map);
    if (!viewport) return;

    const rect = viewport.rect;
    const camW = viewport.camW;
    const camH = viewport.camH;
    // Overlays em CSS viewport → espaço da câmera (mesmo de map.project)
    const scaleX = rect.width > 0 ? camW / rect.width : 1;
    const scaleY = rect.height > 0 ? camH / rect.height : 1;
    const rawBox = computeUnobstructedMapBox(rect);
    const visLeft = rawBox.visLeft * scaleX;
    const visRight = rawBox.visRight * scaleX;
    const visTop = rawBox.visTop * scaleY;
    const visBottom = rawBox.visBottom * scaleY;
    const visW = visRight - visLeft;
    const visH = visBottom - visTop;
    if (!(visW > 110 && visH > 110)) return;

    const triggerX = Math.max(44, Math.min(110, Math.round(visW * 0.16)));
    const triggerTop = Math.max(52, Math.min(120, Math.round(visH * 0.14)));
    const triggerBottom = Math.max(76, Math.min(130, Math.round(visH * 0.16)));

    const safeLeft = visLeft + triggerX;
    const safeRight = visRight - triggerX;
    const safeTop = visTop + triggerTop;
    const safeBottom = visBottom - triggerBottom;

    // Ícone dentro da zona central segura: nenhum pan necessário
    if (pt.x >= safeLeft && pt.x <= safeRight && pt.y >= safeTop && pt.y <= safeBottom) {
      lastAutoPanAttempt = null;
      activeAutoPanTarget = null;
      return;
    }

    const targetMarginX = Math.min(
      Math.floor(visW * 0.45),
      Math.max(triggerX + 34, Math.min(210, Math.round(visW * 0.3)))
    );
    const targetMarginTop = Math.min(
      Math.floor(visH * 0.45),
      Math.max(triggerTop + 38, Math.min(210, Math.round(visH * 0.28)))
    );
    const targetMarginBottom = Math.min(
      Math.floor(visH * 0.45),
      Math.max(triggerBottom + 38, Math.min(210, Math.round(visH * 0.28)))
    );

    let dx = 0;
    let dy = 0;
    if (pt.x < safeLeft) {
      dx = pt.x - (visLeft + targetMarginX);
    } else if (pt.x > safeRight) {
      dx = pt.x - (visRight - targetMarginX);
    }

    if (pt.y < safeTop) {
      dy = pt.y - (visTop + targetMarginTop);
    } else if (pt.y > safeBottom) {
      dy = pt.y - (visBottom - targetMarginBottom);
    }

    // Se já há uma animação em andamento levando para um destino próximo, deixa concluir suavemente
    if (!forceImmediate && now < autoPanBusyUntil && activeAutoPanTarget) {
      try {
        let prevTargetPt = null;
        if (detected.engine === 'leaflet' && typeof map.latLngToContainerPoint === 'function') {
          prevTargetPt = map.latLngToContainerPoint([activeAutoPanTarget.lat, activeAutoPanTarget.lng]);
        } else if (typeof map.project === 'function') {
          prevTargetPt = map.project([activeAutoPanTarget.lng, activeAutoPanTarget.lat]);
        }
        const currCenterPt =
          detected.engine === 'leaflet' && typeof map.latLngToContainerPoint === 'function'
            ? map.latLngToContainerPoint(map.getCenter())
            : typeof map.project === 'function'
              ? map.project(map.getCenter())
              : null;
        if (prevTargetPt && currCenterPt) {
          const desiredX = currCenterPt.x + dx;
          const desiredY = currCenterPt.y + dy;
          if (Math.hypot(desiredX - prevTargetPt.x, desiredY - prevTargetPt.y) < 95) {
            return;
          }
        } else {
          return;
        }
      } catch (_) {
        return;
      }
    }

    let currCenter = null;
    try {
      const c = map.getCenter();
      if (c && Number.isFinite(Number(c.lng)) && Number.isFinite(Number(c.lat))) {
        currCenter = { lng: Number(c.lng), lat: Number(c.lat) };
      }
    } catch (_) {}

    // Pan anterior sem efeito: jumpTo imediato em vez de zerar o eixo (evita 1s sem acompanhamento)
    if (!forceImmediate && currCenter && lastAutoPanAttempt && now >= lastAutoPanAttempt.doneAt) {
      if (now < lastAutoPanAttempt.retryAt) {
        const centerUnchangedLng = Math.abs(currCenter.lng - lastAutoPanAttempt.lng) < 1e-6;
        const centerUnchangedLat = Math.abs(currCenter.lat - lastAutoPanAttempt.lat) < 1e-6;
        const sameSignStuck =
          (dx !== 0 && lastAutoPanAttempt.signX === Math.sign(dx) && centerUnchangedLng) ||
          (dy !== 0 && lastAutoPanAttempt.signY === Math.sign(dy) && centerUnchangedLat);
        if (sameSignStuck && (centerUnchangedLng || centerUnchangedLat)) {
          isProgrammaticAutoPan = true;
          jumpCameraTo(detected, map, pos.mapX, pos.mapY);
          setTimeout(function() { isProgrammaticAutoPan = false; }, 60);
          lastAutoPanAttempt = {
            lng: currCenter.lng,
            lat: currCenter.lat,
            signX: Math.sign(dx),
            signY: Math.sign(dy),
            doneAt: now + 80,
            retryAt: now + 400
          };
          activeAutoPanTarget = { lng: pos.mapX, lat: pos.mapY, expiresAt: now + 80 };
          autoPanBusyUntil = now + 80;
          return;
        }
      } else {
        lastAutoPanAttempt = null;
      }
    }

    if (Math.hypot(dx, dy) < 5) return;

    const veryFar = Math.abs(dx) > visW * 1.1 || Math.abs(dy) > visH * 1.1;
    const animDurationMs = veryFar ? 360 : 280;

    let targetCenter = { lng: pos.mapX, lat: pos.mapY };
    try {
      if (!veryFar) {
        if (
          detected.engine === 'leaflet' &&
          typeof map.latLngToContainerPoint === 'function' &&
          typeof map.containerPointToLatLng === 'function'
        ) {
          const cPt = map.latLngToContainerPoint(map.getCenter());
          const nextLL = map.containerPointToLatLng([cPt.x + dx, cPt.y + dy]);
          if (nextLL && Number.isFinite(Number(nextLL.lng)) && Number.isFinite(Number(nextLL.lat))) {
            targetCenter = { lng: Number(nextLL.lng), lat: Number(nextLL.lat) };
          }
        } else if (typeof map.project === 'function' && typeof map.unproject === 'function') {
          const cPt = map.project(map.getCenter());
          const nextLL = map.unproject([cPt.x + dx, cPt.y + dy]);
          if (nextLL && Number.isFinite(Number(nextLL.lng)) && Number.isFinite(Number(nextLL.lat))) {
            targetCenter = { lng: Number(nextLL.lng), lat: Number(nextLL.lat) };
          }
        }
      }
    } catch (_) {}

    if (currCenter) {
      lastAutoPanAttempt = {
        lng: currCenter.lng,
        lat: currCenter.lat,
        signX: Math.sign(dx),
        signY: Math.sign(dy),
        doneAt: now + animDurationMs + 90,
        retryAt: now + animDurationMs + 1100
      };
    }
    activeAutoPanTarget = {
      lng: targetCenter.lng,
      lat: targetCenter.lat,
      expiresAt: now + animDurationMs + 40
    };
    autoPanStartedAt = now;
    autoPanBusyUntil = now + animDurationMs + 35;
    isProgrammaticAutoPan = true;
    setTimeout(function() { isProgrammaticAutoPan = false; }, animDurationMs + 90);

    if (postPanVerifyTimer) clearTimeout(postPanVerifyTimer);
    if (currCenter) {
      const startSnap = { lng: currCenter.lng, lat: currCenter.lat };
      const fallbackTarget = { lng: targetCenter.lng, lat: targetCenter.lat };
      postPanVerifyTimer = setTimeout(function() {
        postPanVerifyTimer = null;
        if (!keepIconVisibleEnabled || isUserDraggingMap || isMarkerDragging) return;
        try {
          const after = map.getCenter();
          if (!after) return;
          const unmoved =
            Math.abs(Number(after.lng) - startSnap.lng) < 1e-7 &&
            Math.abs(Number(after.lat) - startSnap.lat) < 1e-7;
          if (unmoved) {
            isProgrammaticAutoPan = true;
            jumpCameraTo(detected, map, fallbackTarget.lng, fallbackTarget.lat);
            // Libera o anti-loop para nova tentativa logo após o jump
            lastAutoPanAttempt = null;
            setTimeout(function() { isProgrammaticAutoPan = false; }, 60);
          }
        } catch (_) {}
      }, animDurationMs + 45);
    }

    try {
      if (detected.engine === 'leaflet') {
        if (typeof map.panTo === 'function') {
          map.panTo([targetCenter.lat, targetCenter.lng], {
            animate: true,
            duration: animDurationMs / 1000,
            easeLinearity: 0.2
          });
        } else if (typeof map.panBy === 'function') {
          map.panBy([Math.round(dx), Math.round(dy)], {
            animate: true,
            duration: animDurationMs / 1000,
            easeLinearity: 0.2
          });
        } else if (typeof map.setView === 'function') {
          map.setView([targetCenter.lat, targetCenter.lng], map.getZoom());
        }
      } else {
        // MapGenie / MapLibre: panTo([lng, lat]) no deslocamento longo; easeTo no curto
        if (veryFar && typeof map.panTo === 'function') {
          map.panTo([targetCenter.lng, targetCenter.lat]);
        } else if (typeof map.easeTo === 'function') {
          map.easeTo({
            center: [targetCenter.lng, targetCenter.lat],
            duration: animDurationMs,
            easing: easeOutQuad,
            essential: true
          });
        } else if (typeof map.panTo === 'function') {
          map.panTo([targetCenter.lng, targetCenter.lat]);
        } else if (typeof map.panBy === 'function') {
          map.panBy([Math.round(dx), Math.round(dy)], {
            duration: animDurationMs,
            easing: easeOutQuad,
            essential: true
          });
        } else if (typeof map.jumpTo === 'function') {
          map.jumpTo({ center: [targetCenter.lng, targetCenter.lat] });
        }
      }
    } catch (err) {
      console.warn('[GameLiveMap] Auto-pan error:', err);
    }
  }

  ensureGlobalBridgeListeners();

  const NAMED_COLOR_OVERRIDES = {
    burgundy: '#800020',
    cream: '#fffdd0',
    emerald: '#50c878',
    mint: '#3eb489',
    peach: '#ffcba4',
    rose: '#ff007f',
    rust: '#b7410e'
  };

  function normalizeColor(c) {
    if (!c || typeof c !== 'string') return null;
    const key = c.trim().toLowerCase();
    if (!key || key === 'transparent' || key === 'none' || key === 'inherit' || key === 'currentcolor') {
      return null;
    }
    if (colorNormCache.has(key)) return colorNormCache.get(key);
    let candidate = NAMED_COLOR_OVERRIDES[key] || key.replace(/_/g, '');
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(candidate)) {
      candidate = '#' + candidate;
    }
    try {
      if (!colorProbeCtx) {
        const cv = document.createElement('canvas');
        cv.width = 1;
        cv.height = 1;
        colorProbeCtx = cv.getContext('2d');
      }
      if (colorProbeCtx) {
        colorProbeCtx.fillStyle = '#010203';
        colorProbeCtx.fillStyle = candidate;
        const parsed = colorProbeCtx.fillStyle;
        if (parsed && (parsed !== '#010203' || candidate === '#010203')) {
          if (parsed === '#ffffff' || parsed === '#000000' || parsed === 'rgba(0, 0, 0, 0)') {
            colorNormCache.set(key, null);
            return null;
          }
          colorNormCache.set(key, parsed);
          return parsed;
        }
      }
    } catch (_) {}
    colorNormCache.set(key, null);
    return null;
  }

  function getEffectiveRadiusPx(detected, pos) {
    const safeDist = Math.max(5, Number(proximityRadiusDistance) || 120);
    const det = detected || detectMapEngine();
    const refPos = pos || lastPos;
    if (det && det.map && refPos) {
      const map = det.map;
      let dx = Number(proximityDeltaMapX) || 0;
      let dy = Number(proximityDeltaMapY) || 0;

      if (!(dx > 0 && dy > 0)) {
        try {
          const b = extractMapBounds(det);
          if (
            b &&
            !(b.crsType === 'EPSG:3857' && Math.abs(b.east - b.west) >= 350) &&
            Math.abs(b.east - b.west) > 1e-6 &&
            Math.abs(b.north - b.south) > 1e-6
          ) {
            dx = (safeDist * Math.abs(b.east - b.west)) / 4000;
            dy = (safeDist * Math.abs(b.north - b.south)) / 4000;
          }
        } catch (_) {}
      }

      if (dx > 0 && dy > 0) {
        try {
          if (det.engine === 'leaflet' && typeof map.latLngToContainerPoint === 'function') {
            const p0 = map.latLngToContainerPoint([refPos.mapY, refPos.mapX]);
            const px = map.latLngToContainerPoint([refPos.mapY, refPos.mapX + dx]);
            const py = map.latLngToContainerPoint([refPos.mapY + dy, refPos.mapX]);
            const rx = Math.hypot(px.x - p0.x, px.y - p0.y);
            const ry = Math.hypot(py.x - p0.x, py.y - p0.y);
            const r = (rx + ry) / 2;
            if (Number.isFinite(r) && r > 0) {
              return Math.max(2, Math.min(2400, r));
            }
          } else if (typeof map.project === 'function') {
            const p0 = map.project([refPos.mapX, refPos.mapY]);
            const px = map.project([refPos.mapX + dx, refPos.mapY]);
            const py = map.project([refPos.mapX, refPos.mapY + dy]);
            const rx = Math.hypot(px.x - p0.x, px.y - p0.y);
            const ry = Math.hypot(py.x - p0.x, py.y - p0.y);
            const r = (rx + ry) / 2;
            if (Number.isFinite(r) && r > 0) {
              return Math.max(2, Math.min(2400, r));
            }
          }
        } catch (_) {}
      }

      try {
        if (typeof map.getZoom === 'function') {
          const z = Number(map.getZoom());
          if (Number.isFinite(z)) {
            if (proximityFallbackZoomRef === null) {
              proximityFallbackZoomRef = z;
            }
            const scaled = (safeDist / 2.4) * Math.pow(2, z - proximityFallbackZoomRef);
            if (Number.isFinite(scaled) && scaled > 0) {
              return Math.max(2, Math.min(2400, scaled));
            }
          }
        }
      } catch (_) {}
    }
    return Math.max(5, Math.min(600, safeDist / 2.4));
  }

  function applyRadiusElementStyle(el) {
    if (!el) return;
    el.style.left = '50%';
    el.style.top = currentAnchorBottom ? '100%' : '50%';
    if (!proximityRadiusVisible || !lastPos) {
      el.style.display = 'none';
      lastRenderedDiameterPx = 0;
      return;
    }
    const radius = getEffectiveRadiusPx(detectMapEngine(), lastPos);
    const diameter = Math.max(4, Math.round(radius * 2));
    lastRenderedDiameterPx = diameter;
    const activeCol = proximityActiveColor ? normalizeColor(proximityActiveColor) : null;
    el.style.display = 'block';
    el.style.width = diameter + 'px';
    el.style.height = diameter + 'px';
    if (activeCol) {
      el.style.background = 'color-mix(in srgb, ' + activeCol + ' 18%, transparent)';
      el.style.border = '2px solid color-mix(in srgb, ' + activeCol + ' 78%, transparent)';
      el.style.boxShadow =
        '0 0 14px color-mix(in srgb, ' + activeCol + ' 28%, transparent), inset 0 0 14px color-mix(in srgb, ' + activeCol + ' 12%, transparent)';
    } else {
      el.style.background = 'rgba(56, 189, 248, 0.13)';
      el.style.border = '1.5px solid rgba(56, 189, 248, 0.52)';
      el.style.boxShadow = '0 0 12px rgba(56, 189, 248, 0.16), inset 0 0 12px rgba(56, 189, 248, 0.08)';
    }
  }

  function getRenderedCircleGeometry(detected, pos) {
    if (!detected || !detected.map || !pos) return null;
    const map = detected.map;
    let container = null;
    let projPt = null;
    try {
      if (detected.engine === 'leaflet') {
        container =
          (typeof map.getContainer === 'function' && map.getContainer()) ||
          document.querySelector('.leaflet-container');
        projPt = map.latLngToContainerPoint([pos.mapY, pos.mapX]);
      } else {
        container =
          (typeof map.getContainer === 'function' && map.getContainer()) ||
          (typeof map.getCanvasContainer === 'function' && map.getCanvasContainer()) ||
          document.querySelector('.mapboxgl-map, .maplibregl-map, .mapboxgl-canvas-container, .maplibregl-canvas-container');
        projPt = map.project([pos.mapX, pos.mapY]);
      }
    } catch (_) {
      return null;
    }
    if (!container || !projPt || !Number.isFinite(projPt.x) || !Number.isFinite(projPt.y)) return null;

    syncEmbeddedRadiusElements();

    const containerRect = container.getBoundingClientRect();
    const cssScaleX = container.clientWidth > 0 ? containerRect.width / container.clientWidth : 1;
    const cssScaleY = container.clientHeight > 0 ? containerRect.height / container.clientHeight : 1;
    const avgScale = (cssScaleX + cssScaleY) / 2;

    const activeEl = detected.engine === 'leaflet' ? leafletRadiusEl : mapboxRadiusEl;
    const matchesLastPos =
      lastPos &&
      Math.abs(lastPos.mapX - pos.mapX) < 1e-6 &&
      Math.abs(lastPos.mapY - pos.mapY) < 1e-6;

    if (
      matchesLastPos &&
      proximityRadiusVisible &&
      activeEl &&
      activeEl.isConnected &&
      activeEl.style.display !== 'none'
    ) {
      const rRect = activeEl.getBoundingClientRect();
      if (rRect.width >= 4 && rRect.height >= 4) {
        return {
          container: container,
          containerRect: containerRect,
          cssScaleX: cssScaleX,
          cssScaleY: cssScaleY,
          cx: (rRect.left + rRect.width / 2) - containerRect.left,
          cy: (rRect.top + rRect.height / 2) - containerRect.top,
          radiusPx: (rRect.width + rRect.height) / 4,
          projCx: projPt.x,
          projCy: projPt.y,
          projRadiusPx: ((rRect.width + rRect.height) / 4) / Math.max(1e-3, avgScale)
        };
      }
    }

    const rawRadius = getEffectiveRadiusPx(detected, pos);
    const exactDiameter = Math.max(4, Math.round(rawRadius * 2));
    const exactCssRadius = exactDiameter / 2;
    return {
      container: container,
      containerRect: containerRect,
      cssScaleX: cssScaleX,
      cssScaleY: cssScaleY,
      cx: projPt.x * cssScaleX,
      cy: projPt.y * cssScaleY,
      radiusPx: exactCssRadius * avgScale,
      projCx: projPt.x,
      projCy: projPt.y,
      projRadiusPx: exactCssRadius
    };
  }

  function computePinVisualDistance(cx, cy, tipX, tipY, headOffsetPx) {
    const offset = Math.max(0, Number(headOffsetPx) || 0);
    if (offset <= 0) {
      return Math.hypot(tipX - cx, tipY - cy);
    }
    const clampedY = Math.max(tipY - offset, Math.min(tipY, cy));
    return Math.hypot(tipX - cx, clampedY - cy);
  }

  function createEmbeddedPinElements() {
    const wrap = document.createElement('div');
    wrap.className = 'glm-pin-wrap';
    wrap.style.cssText = 'position:relative;width:36px;height:36px;overflow:visible;';

    const radiusEl = document.createElement('div');
    radiusEl.className = 'glm-proximity-radius';
    radiusEl.style.cssText =
      'position:absolute;left:50%;top:' + (currentAnchorBottom ? '100%' : '50%') + ';' +
      'pointer-events:none;user-select:none;border-radius:50%;box-sizing:border-box;' +
      'transform:translate(-50%,-50%);display:none;z-index:0;' +
      'transition:background 0.2s ease,border-color 0.2s ease,box-shadow 0.2s ease;';

    const imgEl = document.createElement('img');
    imgEl.className = 'glm-player-img';
    imgEl.style.cssText =
      'position:relative;z-index:1;width:36px;height:36px;display:block;pointer-events:none;' +
      'filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));';
    if (currentIconDataUrl) {
      imgEl.src = currentIconDataUrl;
    }

    wrap.appendChild(radiusEl);
    wrap.appendChild(imgEl);
    applyRadiusElementStyle(radiusEl);
    return { wrap: wrap, radiusEl: radiusEl, imgEl: imgEl };
  }

  function syncEmbeddedRadiusElements() {
    if (leafletMarker && typeof leafletMarker.getElement === 'function') {
      const root = leafletMarker.getElement();
      if (root) {
        root.style.overflow = 'visible';
        const rEl = root.querySelector ? root.querySelector('.glm-proximity-radius') : null;
        if (rEl) leafletRadiusEl = rEl;
      }
    }
    if (leafletRadiusEl) applyRadiusElementStyle(leafletRadiusEl);
    if (mapboxRadiusEl) applyRadiusElementStyle(mapboxRadiusEl);
  }

  function isLeafletMap(o) {
    return !!(
      o &&
      typeof o === 'object' &&
      typeof o.getCenter === 'function' &&
      typeof o.latLngToLayerPoint === 'function' &&
      typeof o.layerPointToLatLng === 'function' &&
      typeof o.getPanes === 'function' &&
      typeof o.on === 'function'
    );
  }

  function isMapboxMap(o) {
    if (!o || typeof o !== 'object') return false;
    // JeanRopke: window.map é HTMLDivElement #map — não confundir com a API
    try {
      if (typeof Node !== 'undefined' && o instanceof Node) return false;
    } catch (_) {}
    return !!(
      typeof o.getCenter === 'function' &&
      typeof o.project === 'function' &&
      typeof o.unproject === 'function' &&
      typeof o.on === 'function'
    );
  }

  const SKIP_WINDOW_KEYS = new Set([
    'window', 'self', 'top', 'parent', 'frames', 'document', 'location', 'history',
    'navigator', 'screen', 'performance', 'localStorage', 'sessionStorage', 'caches',
    'indexedDB', 'crypto', 'console', 'styleMedia', 'visualViewport', 'clientInformation',
    'customElements', 'speechSynthesis', 'chrome', '__glmApi', 'L', 'jQuery', '$',
    'React', 'ReactDOM', 'mapboxgl', 'maplibregl', 'google', 'gtag', 'dataLayer'
  ]);

  function deepFindMap(root, maxDepth) {
    const visited = new Set();
    let inspected = 0;
    const queue = [{ obj: root, depth: 0 }];

    while (queue.length > 0 && inspected < 4000) {
      const { obj, depth } = queue.shift();
      if (!obj || typeof obj !== 'object') continue;
      if (typeof Node !== 'undefined' && obj instanceof Node) continue;
      if (visited.has(obj)) continue;
      visited.add(obj);
      inspected++;

      try {
        if (isLeafletMap(obj)) return { engine: 'leaflet', map: obj };
        if (isMapboxMap(obj)) return { engine: 'mapbox', map: obj };
      } catch (_) {
        continue;
      }

      if (depth >= maxDepth) continue;

      let keys;
      try {
        keys = depth <= 1 ? Object.getOwnPropertyNames(obj) : Object.keys(obj);
      } catch (_) {
        continue;
      }

      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (depth === 0 && SKIP_WINDOW_KEYS.has(k)) continue;
        if (k.startsWith('on') || k.startsWith('__glm') || k.startsWith('webpack')) continue;
        try {
          const child = obj[k];
          if (child && typeof child === 'object' && !visited.has(child)) {
            queue.push({ obj: child, depth: depth + 1 });
          }
        } catch (_) {}
      }
    }
    return null;
  }

  function findInDomAndReact() {
    const selectors = ['.leaflet-container', '.mapboxgl-map', '.maplibregl-map', '#map', '#app', 'body > div'];
    for (const sel of selectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        for (const key of Object.getOwnPropertyNames(el)) {
          if (key.startsWith('__react') || key.startsWith('on')) continue;
          try {
            const propVal = el[key];
            if (propVal && typeof propVal === 'object') {
              const directMatch = deepFindMap(propVal, 3);
              if (directMatch) return directMatch;
            }
          } catch (_) {}
        }

        // Vue 2 / Vue 3
        const vueRoots = [el.__vue__, el.__vue_app__, el.__vueParentComponent];
        for (const vr of vueRoots) {
          if (vr && typeof vr === 'object') {
            const fromVue = deepFindMap(vr, 4);
            if (fromVue) return fromVue;
          }
        }

        const fiberKey = Object.keys(el).find(
          (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$') || k.startsWith('__reactProps$')
        );
        if (fiberKey) {
          let fiber = el[fiberKey];
          let steps = 0;
          while (fiber && steps < 80) {
            steps++;
            for (const c of [fiber.stateNode, fiber.memoizedProps]) {
              if (!c || typeof c !== 'object') continue;
              const found = deepFindMap(c, 2);
              if (found) return found;
            }
            let hook = fiber.memoizedState;
            let hookSteps = 0;
            while (hook && typeof hook === 'object' && hookSteps < 30) {
              hookSteps++;
              if (hook.memoizedState && typeof hook.memoizedState === 'object') {
                const target = hook.memoizedState.current || hook.memoizedState;
                const found = deepFindMap(target, 2);
                if (found) return found;
              }
              hook = hook.next;
            }
            fiber = fiber.return;
          }
        }
      }
    }
    return null;
  }

  function hookLeaflet(L) {
    if (!L) return;
    if (typeof L.map === 'function' && !L.map.__glmHooked) {
      const origFactory = L.map;
      L.map = function(...args) {
        const m = origFactory.apply(this, args);
        if (m && typeof m.getCenter === 'function') {
          window.__glmLeafletMap = m;
          restoreAll();
        }
        return m;
      };
      L.map.__glmHooked = true;
    }
    if (!L.Map || L.Map.prototype.__glmHooked) return;
    const origInit = L.Map.prototype.initialize;
    L.Map.prototype.initialize = function(...args) {
      const res = origInit.apply(this, args);
      leafletMap = this;
      window.__glmLeafletMap = this;
      return res;
    };
    ['invalidateSize', '_onResize', 'fire', 'setView'].forEach((method) => {
      const orig = L.Map.prototype[method];
      if (typeof orig === 'function') {
        L.Map.prototype[method] = function(...args) {
          if (!leafletMap && isLeafletMap(this)) {
            leafletMap = this;
            window.__glmLeafletMap = this;
          }
          return orig.apply(this, args);
        };
      }
    });
    L.Map.prototype.__glmHooked = true;
  }

  function isDomNode(obj) {
    try {
      return typeof Node !== 'undefined' && obj instanceof Node;
    } catch (_) {
      return false;
    }
  }

  /** Reinstala captura ESM se o DOM MapLibre existe mas a instância ainda não foi pega (JeanRopke). */
  function ensureLateMaplibreCaptureHook() {
    if (mapboxMap || (window.__glmMapboxMap && isMapboxMap(window.__glmMapboxMap))) return;
    const hasMlDom = document.querySelectorAll('.maplibregl-map, .mapboxgl-map').length > 0;
    if (!hasMlDom) return;
    if (window.__glmCanvasHookInstalled) return;
    try {
      Object.defineProperty(Object.prototype, '_canvasContainer', {
        configurable: true,
        enumerable: false,
        get() { return undefined; },
        set(val) {
          Object.defineProperty(this, '_canvasContainer', {
            value: val,
            writable: true,
            enumerable: true,
            configurable: true
          });
          if (
            val &&
            val.classList &&
            (val.classList.contains('maplibregl-canvas-container') ||
              val.classList.contains('mapboxgl-canvas-container')) &&
            isMapboxMap(this)
          ) {
            mapboxMap = this;
            window.__glmMapboxMap = this;
            try { delete Object.prototype._canvasContainer; } catch (_) {}
            window.__glmCanvasHookInstalled = false;
          }
        }
      });
      window.__glmCanvasHookInstalled = true;
    } catch (_) {}
  }

  function detectMapEngine() {
    if (leafletMap && isLeafletMap(leafletMap)) return { engine: 'leaflet', map: leafletMap };
    if (mapboxMap && isMapboxMap(mapboxMap)) return { engine: 'mapbox', map: mapboxMap };

    if (window.__glmLeafletMap && isLeafletMap(window.__glmLeafletMap)) {
      leafletMap = window.__glmLeafletMap;
      return { engine: 'leaflet', map: leafletMap };
    }
    if (window.__glmMapboxMap && isMapboxMap(window.__glmMapboxMap)) {
      mapboxMap = window.__glmMapboxMap;
      return { engine: 'mapbox', map: mapboxMap };
    }

    // DOM MapLibre sem instância: reforça hook ESM (JeanRopke não expõe maplibregl global)
    ensureLateMaplibreCaptureHook();

    // Bindings lexicais globais (const/class no topo, ex: MapBase.map no JeanRopke legado Leaflet)
    try {
      if (typeof MapBase !== 'undefined' && MapBase && MapBase.map && isLeafletMap(MapBase.map)) {
        leafletMap = MapBase.map;
        return { engine: 'leaflet', map: leafletMap };
      }
    } catch (_) {}
    try {
      // JeanRopke moderno: binding lexical "map"; window.map costuma ser o HTMLElement #map (nao a API)
      if (typeof map !== 'undefined' && map && !isDomNode(map)) {
        if (isLeafletMap(map)) { leafletMap = map; return { engine: 'leaflet', map: leafletMap }; }
        if (isMapboxMap(map)) { mapboxMap = map; return { engine: 'mapbox', map: mapboxMap }; }
      }
    } catch (_) {}

    const priorityRoots = [window.map, window.MapBase, window.MG, window.app, window.mapInstance, window._map];
    for (const root of priorityRoots) {
      if (!root || typeof root !== 'object' || isDomNode(root)) continue;
      const found = deepFindMap(root, 2);
      if (found) {
        if (found.engine === 'leaflet') leafletMap = found.map;
        if (found.engine === 'mapbox') mapboxMap = found.map;
        return found;
      }
    }

    if (window.L) {
      hookLeaflet(window.L);
      try { window.dispatchEvent(new Event('resize')); } catch (_) {}
      if (leafletMap && isLeafletMap(leafletMap)) return { engine: 'leaflet', map: leafletMap };
    }

    const fromDom = findInDomAndReact();
    if (fromDom) {
      if (fromDom.engine === 'leaflet') leafletMap = fromDom.map;
      if (fromDom.engine === 'mapbox') mapboxMap = fromDom.map;
      return fromDom;
    }

    const fromWindow = deepFindMap(window, 3);
    if (fromWindow) {
      if (fromWindow.engine === 'leaflet') leafletMap = fromWindow.map;
      if (fromWindow.engine === 'mapbox') mapboxMap = fromWindow.map;
      return fromWindow;
    }

    return null;
  }

  function buildDiagnostic() {
    const lCount = document.querySelectorAll('.leaflet-container').length;
    const mEl = document.querySelector('.mapboxgl-map, .maplibregl-map');
    const mCount = document.querySelectorAll('.mapboxgl-map, .maplibregl-map').length;
    const cCount = document.querySelectorAll('canvas').length;
    const iframes = document.querySelectorAll('iframe').length;
    let hasMapBase = false;
    try { hasMapBase = typeof MapBase !== 'undefined'; } catch (_) {}
    let mKeys = '';
    if (mEl) {
      try {
        mKeys = Object.getOwnPropertyNames(mEl).filter((k) => !k.startsWith('on')).slice(0, 8).join('|');
      } catch (_) {}
    }
    return 'url=' + location.href +
      ', title=' + JSON.stringify(document.title) +
      ', state=' + document.readyState +
      ', earlyHook=' + (!!window.__glmEarlyHook) +
      ', canvasHook=' + (!!window.__glmCanvasHookInstalled) +
      ', glmMap=' + (!!window.__glmMapboxMap) +
      ', L=' + (!!window.L) + ', MapBase=' + hasMapBase + ', mb=' + (!!(window.mapboxgl || window.maplibregl)) +
      ', leafletDOM=' + lCount + ', mapboxDOM=' + mCount + (mKeys ? '[' + mKeys + ']' : '') + ', canvas=' + cCount + ', iframes=' + iframes;
  }

  function buildLeafletIcon(L, angle) {
    const anchorY = currentAnchorBottom ? 36 : 18;
    const topPct = currentAnchorBottom ? '100%' : '50%';
    const radiusStyle =
      'position:absolute;left:50%;top:' + topPct + ';' +
      'pointer-events:none;user-select:none;border-radius:50%;box-sizing:border-box;' +
      'transform:translate(-50%,-50%);display:none;z-index:0;' +
      'transition:background 0.2s ease,border-color 0.2s ease,box-shadow 0.2s ease;';

    let visualHtml = '';
    if (currentIconDataUrl) {
      const rotCss = typeof angle === 'number'
        ? 'transform:rotate(' + ((angle * 180) / Math.PI) + 'deg);'
        : '';
      visualHtml =
        '<img class="glm-player-img" src="' + currentIconDataUrl + '" ' +
        'style="position:relative;z-index:1;width:36px;height:36px;display:block;pointer-events:none;' +
        rotCss + 'filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));" />';
    } else {
      visualHtml =
        '<div class="glm-player-dot" style="position:relative;z-index:1;margin:7px;width:22px;height:22px;border-radius:50%;background:#38bdf8;border:3px solid #fff;box-shadow:0 0 10px rgba(0,0,0,0.75);pointer-events:none;"></div>';
    }

    return L.divIcon({
      className: 'glm-player-pin',
      html:
        '<div class="glm-pin-wrap" style="position:relative;width:36px;height:36px;overflow:visible;">' +
        '<div class="glm-proximity-radius" style="' + radiusStyle + '"></div>' +
        visualHtml +
        '</div>',
      iconSize: [36, 36],
      iconAnchor: [18, anchorY]
    });
  }

  function syncLeafletMarkerDom(angle) {
    if (!leafletMarker || typeof leafletMarker.getElement !== 'function') return;
    const root = leafletMarker.getElement();
    if (!root) return;
    root.style.overflow = 'visible';
    root.style.background = 'transparent';
    root.style.border = 'none';
    const img = root.querySelector ? root.querySelector('.glm-player-img') : null;
    if (img) {
      if (currentIconDataUrl && img.getAttribute('src') !== currentIconDataUrl) {
        img.src = currentIconDataUrl;
      }
      if (typeof angle === 'number') {
        img.style.transform = 'rotate(' + ((angle * 180) / Math.PI) + 'deg)';
      } else {
        img.style.transform = '';
      }
    }
    const rEl = root.querySelector ? root.querySelector('.glm-proximity-radius') : null;
    if (rEl) {
      leafletRadiusEl = rEl;
      applyRadiusElementStyle(leafletRadiusEl);
    }
  }

  function ensureLeafletMarker(map, pos) {
    const latLng = [pos.mapY, pos.mapX];
    ensureMapRecheckBound(map);

    // 1. Se window.L estiver acessível, usa L.marker nativo com divIcon contendo o raio embutido
    if (window.L && typeof window.L.marker === 'function') {
      if (leafletCustomEl) { leafletCustomEl.remove(); leafletCustomEl = null; }
      const anchorKey = (currentAnchorBottom ? '1' : '0') + '|' + (currentIconDataUrl ? 'img' : 'dot');
      if (!leafletMarker) {
        lastLeafletAnchorKey = anchorKey;
        leafletMarker = window.L.marker(latLng, {
          icon: buildLeafletIcon(window.L, pos.angle),
          draggable: true,
          autoPan: true
        }).addTo(map);
        leafletMarker.bindTooltip('Jogador (Arraste para ajustar)', { direction: 'top' });
        leafletMarker.on('dragstart', function() {
          isMarkerDragging = true;
        });
        leafletMarker.on('dragend', function() {
          isMarkerDragging = false;
          const ll = leafletMarker.getLatLng();
          lastPos = { mapX: ll.lng, mapY: ll.lat, angle: pos.angle };
          window.postMessage({ source: 'glm-page', type: 'marker-dragged', mapX: ll.lng, mapY: ll.lat }, '*');
        });
      } else {
        leafletMarker.setLatLng(latLng);
        if (anchorKey !== lastLeafletAnchorKey) {
          lastLeafletAnchorKey = anchorKey;
          leafletMarker.setIcon(buildLeafletIcon(window.L, pos.angle));
        }
      }
      syncLeafletMarkerDom(pos.angle);
      return true;
    }

    // 2. Leaflet encapsulado em módulo sem window.L: injeta direto no markerPane via API da instância map
    const panes = map.getPanes();
    const markerPane = panes.markerPane || panes.overlayPane;
    if (!markerPane) return false;

    leafletCustomLatLng = latLng;
    function syncLeafletPanePos() {
      if (!leafletCustomEl || !leafletCustomLatLng) return;
      const pt = map.latLngToLayerPoint(leafletCustomLatLng);
      leafletCustomEl.style.left = pt.x + 'px';
      leafletCustomEl.style.top = pt.y + 'px';
    }

    if (!leafletCustomEl) {
      leafletCustomEl = document.createElement('div');
      leafletCustomEl.className = 'leaflet-marker-icon glm-player-pin';
      leafletCustomEl.style.cssText =
        'position:absolute;width:36px;height:36px;overflow:visible;cursor:grab;user-select:none;touch-action:none;margin-left:-18px;margin-top:' +
        (currentAnchorBottom ? '-36px;' : '-18px;');
      const pinDom = createEmbeddedPinElements();
      leafletRadiusEl = pinDom.radiusEl;
      leafletCustomImg = pinDom.imgEl;
      leafletCustomEl.appendChild(pinDom.wrap);

      let dragging = false;
      function stopLeafletDrag() {
        if (!dragging) return;
        dragging = false;
        isMarkerDragging = false;
        leafletCustomEl.style.cursor = 'grab';
        if (map.dragging && map.dragging.enable) map.dragging.enable();
      }
      leafletCustomEl.addEventListener('pointerdown', function(e) {
        dragging = true;
        isMarkerDragging = true;
        leafletCustomEl.style.cursor = 'grabbing';
        if (map.dragging && map.dragging.disable) map.dragging.disable();
        leafletCustomEl.setPointerCapture(e.pointerId);
        e.stopPropagation();
      });
      leafletCustomEl.addEventListener('pointermove', function(e) {
        if (!dragging) return;
        const container = map.getContainer ? map.getContainer() : markerPane;
        const rect = container.getBoundingClientRect();
        const ll = map.containerPointToLatLng
          ? map.containerPointToLatLng([e.clientX - rect.left, e.clientY - rect.top])
          : map.layerPointToLatLng([e.clientX - rect.left, e.clientY - rect.top]);
        leafletCustomLatLng = [ll.lat, ll.lng];
        syncLeafletPanePos();
      });
      leafletCustomEl.addEventListener('pointerup', function(e) {
        if (!dragging) return;
        stopLeafletDrag();
        const container = map.getContainer ? map.getContainer() : markerPane;
        const rect = container.getBoundingClientRect();
        const ll = map.containerPointToLatLng
          ? map.containerPointToLatLng([e.clientX - rect.left, e.clientY - rect.top])
          : map.layerPointToLatLng([e.clientX - rect.left, e.clientY - rect.top]);
        leafletCustomLatLng = [ll.lat, ll.lng];
        lastPos = { mapX: ll.lng, mapY: ll.lat, angle: pos.angle };
        syncLeafletPanePos();
        window.postMessage({ source: 'glm-page', type: 'marker-dragged', mapX: ll.lng, mapY: ll.lat }, '*');
      });
      leafletCustomEl.addEventListener('pointercancel', stopLeafletDrag);
      leafletCustomEl.addEventListener('lostpointercapture', stopLeafletDrag);

      markerPane.appendChild(leafletCustomEl);
      map.on('move zoom viewreset zoomend', syncLeafletPanePos);
    }

    leafletCustomEl.style.marginTop = currentAnchorBottom ? '-36px' : '-18px';
    if (currentIconDataUrl && leafletCustomImg && leafletCustomImg.getAttribute('src') !== currentIconDataUrl) {
      leafletCustomImg.src = currentIconDataUrl;
    }
    if (leafletCustomImg) {
      if (typeof pos.angle === 'number') {
        leafletCustomImg.style.transform = 'rotate(' + ((pos.angle * 180) / Math.PI) + 'deg)';
      } else {
        leafletCustomImg.style.transform = '';
      }
    }
    applyRadiusElementStyle(leafletRadiusEl);
    syncLeafletPanePos();
    return true;
  }

  function ensureMapboxMarker(map, pos) {
    ensureMapRecheckBound(map);
    const mb = window.mapboxgl || window.maplibregl;
    if (mb && mb.Marker) {
      if (mapboxCustomEl) { mapboxCustomEl.remove(); mapboxCustomEl = null; }
      const desiredAnchor = currentAnchorBottom ? 'bottom' : 'center';
      if (mapboxMarker && lastMapboxAnchorKey !== desiredAnchor) {
        try { mapboxMarker.remove(); } catch (_) {}
        mapboxMarker = null;
      }
      if (!mapboxMarker) {
        lastMapboxAnchorKey = desiredAnchor;
        const container = document.createElement('div');
        container.className = 'glm-player-pin';
        container.style.cssText = 'width:36px;height:36px;overflow:visible;cursor:grab;z-index:3;';
        const pinDom = createEmbeddedPinElements();
        mapboxRadiusEl = pinDom.radiusEl;
        mapboxImgEl = pinDom.imgEl;
        container.appendChild(pinDom.wrap);

        mapboxMarker = new mb.Marker({
          element: container,
          draggable: true,
          anchor: desiredAnchor
        })
          .setLngLat([pos.mapX, pos.mapY])
          .addTo(map);

        mapboxMarker.on('dragstart', function() {
          isMarkerDragging = true;
        });
        mapboxMarker.on('dragend', function() {
          isMarkerDragging = false;
          const ll = mapboxMarker.getLngLat();
          lastPos = { mapX: ll.lng, mapY: ll.lat, angle: pos.angle };
          window.postMessage({ source: 'glm-page', type: 'marker-dragged', mapX: ll.lng, mapY: ll.lat }, '*');
        });
      } else {
        mapboxMarker.setLngLat([pos.mapX, pos.mapY]);
        if (mapboxImgEl && currentIconDataUrl && mapboxImgEl.getAttribute('src') !== currentIconDataUrl) {
          mapboxImgEl.src = currentIconDataUrl;
        }
      }
      if (mapboxImgEl) {
        if (typeof pos.angle === 'number') {
          mapboxImgEl.style.transform = 'rotate(' + ((pos.angle * 180) / Math.PI) + 'deg)';
        } else {
          mapboxImgEl.style.transform = '';
        }
      }
      applyRadiusElementStyle(mapboxRadiusEl);
      return true;
    }

    const canvasContainer = map.getCanvasContainer ? map.getCanvasContainer() : document.querySelector('.mapboxgl-canvas-container, .maplibregl-canvas-container');
    if (!canvasContainer) return false;

    mapboxCustomLngLat = [pos.mapX, pos.mapY];
    function syncCustomPos() {
      if (!mapboxCustomEl || !mapboxCustomLngLat) return;
      const pt = map.project(mapboxCustomLngLat);
      mapboxCustomEl.style.left = pt.x + 'px';
      mapboxCustomEl.style.top = pt.y + 'px';
    }

    if (!mapboxCustomEl) {
      mapboxCustomEl = document.createElement('div');
      mapboxCustomEl.className = 'mapboxgl-marker maplibregl-marker glm-player-pin';
      mapboxCustomEl.style.cssText =
        'position:absolute;width:36px;height:36px;overflow:visible;cursor:grab;user-select:none;touch-action:none;' +
        'transform:translate(-50%,' + (currentAnchorBottom ? '-100%' : '-50%') + ');z-index:3;';
      const pinDom = createEmbeddedPinElements();
      mapboxRadiusEl = pinDom.radiusEl;
      mapboxCustomImg = pinDom.imgEl;
      mapboxCustomEl.appendChild(pinDom.wrap);

      let dragging = false;
      function stopMapboxDrag() {
        if (!dragging) return;
        dragging = false;
        isMarkerDragging = false;
        mapboxCustomEl.style.cursor = 'grab';
        if (map.dragPan && map.dragPan.enable) map.dragPan.enable();
      }
      mapboxCustomEl.addEventListener('pointerdown', function(e) {
        dragging = true;
        isMarkerDragging = true;
        mapboxCustomEl.style.cursor = 'grabbing';
        if (map.dragPan && map.dragPan.disable) map.dragPan.disable();
        mapboxCustomEl.setPointerCapture(e.pointerId);
        e.stopPropagation();
      });
      mapboxCustomEl.addEventListener('pointermove', function(e) {
        if (!dragging) return;
        const rect = canvasContainer.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        mapboxCustomEl.style.left = px + 'px';
        mapboxCustomEl.style.top = py + 'px';
      });
      mapboxCustomEl.addEventListener('pointerup', function(e) {
        if (!dragging) return;
        stopMapboxDrag();
        const rect = canvasContainer.getBoundingClientRect();
        const ll = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
        mapboxCustomLngLat = [ll.lng, ll.lat];
        lastPos = { mapX: ll.lng, mapY: ll.lat, angle: pos.angle };
        syncCustomPos();
        window.postMessage({ source: 'glm-page', type: 'marker-dragged', mapX: ll.lng, mapY: ll.lat }, '*');
      });
      mapboxCustomEl.addEventListener('pointercancel', stopMapboxDrag);
      mapboxCustomEl.addEventListener('lostpointercapture', stopMapboxDrag);

      canvasContainer.appendChild(mapboxCustomEl);
      map.on('move', syncCustomPos);
      try { map.on('zoom', syncCustomPos); } catch (_) {}
      try { map.on('resize', syncCustomPos); } catch (_) {}
    }

    mapboxCustomEl.style.transform = 'translate(-50%,' + (currentAnchorBottom ? '-100%' : '-50%') + ')';
    if (currentIconDataUrl && mapboxCustomImg && mapboxCustomImg.getAttribute('src') !== currentIconDataUrl) {
      mapboxCustomImg.src = currentIconDataUrl;
    }
    if (mapboxCustomImg) {
      if (typeof pos.angle === 'number') {
        mapboxCustomImg.style.transform = 'rotate(' + ((pos.angle * 180) / Math.PI) + 'deg)';
      } else {
        mapboxCustomImg.style.transform = '';
      }
    }
    applyRadiusElementStyle(mapboxRadiusEl);
    syncCustomPos();
    return true;
  }

  function parseBoundsLike(b) {
    if (!b) return null;
    let west = NaN, east = NaN, south = NaN, north = NaN;
    try {
      if (typeof b.getWest === 'function' && typeof b.getEast === 'function') {
        west = Number(b.getWest());
        east = Number(b.getEast());
        south = Number(b.getSouth());
        north = Number(b.getNorth());
      } else if (b._southWest && b._northEast) {
        west = Number(b._southWest.lng);
        east = Number(b._northEast.lng);
        south = Number(b._southWest.lat);
        north = Number(b._northEast.lat);
      } else if (b._sw && b._ne) {
        west = Number(b._sw.lng);
        east = Number(b._ne.lng);
        south = Number(b._sw.lat);
        north = Number(b._ne.lat);
      } else if (Array.isArray(b)) {
        if (b.length === 4 && typeof b[0] === 'number') {
          west = Number(b[0]);
          south = Number(b[1]);
          east = Number(b[2]);
          north = Number(b[3]);
        } else if (b.length === 2 && Array.isArray(b[0]) && Array.isArray(b[1])) {
          south = Number(b[0][0]);
          west = Number(b[0][1]);
          north = Number(b[1][0]);
          east = Number(b[1][1]);
        }
      }
    } catch (_) {
      return null;
    }
    if (![west, east, south, north].every(Number.isFinite)) return null;
    if (Math.abs(east - west) < 1e-6 || Math.abs(north - south) < 1e-6) return null;
    return { west, east, south, north };
  }

  function extractMapBounds(detected) {
    if (!detected || !detected.map) return undefined;
    const map = detected.map;
    try {
      if (detected.engine === 'leaflet') {
        const crsCode = (map.options && map.options.crs && map.options.crs.code)
          ? String(map.options.crs.code)
          : 'Simple';

        let tileLayer = null;
        if (map._layers && typeof map._layers === 'object') {
          const layers = Object.values(map._layers);
          for (let i = 0; i < layers.length; i++) {
            const lyr = layers[i];
            if (lyr && (typeof lyr.getTileUrl === 'function' || lyr._url)) {
              if (lyr.options && lyr.options.bounds) {
                const parsed = parseBoundsLike(lyr.options.bounds);
                if (parsed) return { ...parsed, crsType: crsCode };
              }
              if (!tileLayer) tileLayer = lyr;
            }
          }
        }

        if (tileLayer && typeof map.unproject === 'function') {
          let tileSize = 256;
          if (tileLayer.options && typeof tileLayer.options.tileSize === 'number') {
            tileSize = tileLayer.options.tileSize;
          } else if (typeof tileLayer.getTileSize === 'function') {
            const sz = tileLayer.getTileSize();
            if (sz && typeof sz.x === 'number') tileSize = sz.x;
          }
          const z0 = (tileLayer.options && typeof tileLayer.options.minNativeZoom === 'number')
            ? tileLayer.options.minNativeZoom
            : 0;
          const worldPx = tileSize * Math.pow(2, Math.max(0, z0));
          const nw = map.unproject([0, 0], Math.max(0, z0));
          const se = map.unproject([worldPx, worldPx], Math.max(0, z0));
          if (nw && se && Number.isFinite(nw.lng) && Number.isFinite(se.lng)) {
            const unprojBounds = {
              west: Number(nw.lng),
              east: Number(se.lng),
              north: Number(nw.lat),
              south: Number(se.lat),
              crsType: crsCode
            };
            // Confere se maxBounds restringe a área útil (ex: 0.5x do mundo em MapGenie) ou é grade multi-tile em z=0
            const maxB = map.options && parseBoundsLike(map.options.maxBounds);
            if (maxB) {
              const wRatio = Math.abs(maxB.east - maxB.west) / Math.max(1e-6, Math.abs(unprojBounds.east - unprojBounds.west));
              if ((wRatio >= 0.05 && wRatio < 0.95) || wRatio > 2.1) {
                return { ...maxB, crsType: crsCode };
              }
            }
            if (Math.abs(unprojBounds.east - unprojBounds.west) > 1e-6 && Math.abs(unprojBounds.north - unprojBounds.south) > 1e-6) {
              return unprojBounds;
            }
          }
        }

        if (map.options && map.options.maxBounds) {
          const parsedMax = parseBoundsLike(map.options.maxBounds);
          if (parsedMax) return { ...parsedMax, crsType: crsCode };
        }
      } else {
        // MapLibre / Mapbox (WebMercator EPSG:3857)
        // 1. Prioriza os limites exatos dos tiles do mapa (ex: window.mapData.mapConfig.tile_sets[0].bounds no MapGenie)
        try {
          const tileSets =
            window.mapData &&
            window.mapData.mapConfig &&
            Array.isArray(window.mapData.mapConfig.tile_sets)
              ? window.mapData.mapConfig.tile_sets
              : null;
          if (tileSets && tileSets.length > 0 && tileSets[0] && tileSets[0].bounds) {
            const bByZ = tileSets[0].bounds;
            const zKeys = Object.keys(bByZ)
              .map(Number)
              .filter((z) => Number.isFinite(z) && z >= 0)
              .sort((a, b) => b - a);
            for (let i = 0; i < zKeys.length; i++) {
              const z = zKeys[i];
              const zb = bByZ[String(z)];
              if (
                zb &&
                zb.x &&
                zb.y &&
                Number.isFinite(Number(zb.x.min)) &&
                Number.isFinite(Number(zb.x.max)) &&
                Number.isFinite(Number(zb.y.min)) &&
                Number.isFinite(Number(zb.y.max))
              ) {
                const n = Math.pow(2, z);
                const west = (Number(zb.x.min) / n) * 360 - 180;
                const east = ((Number(zb.x.max) + 1) / n) * 360 - 180;
                const tileToLat = function(ty) {
                  const rad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
                  return (rad * 180) / Math.PI;
                };
                let north = tileToLat(Number(zb.y.min));
                let south = tileToLat(Number(zb.y.max) + 1);
                if (south > north) {
                  const tmp = south;
                  south = north;
                  north = tmp;
                }
                const startLat = Number(
                  window.mapData.mapConfig.start_lat ??
                    (typeof map.getCenter === 'function' ? map.getCenter().lat : NaN)
                );
                if (
                  Number.isFinite(startLat) &&
                  (startLat < south - 0.25 || startLat > north + 0.25) &&
                  startLat >= -north - 0.25 &&
                  startLat <= -south + 0.25
                ) {
                  const flippedSouth = -north;
                  const flippedNorth = -south;
                  south = flippedSouth;
                  north = flippedNorth;
                }
                if (Math.abs(east - west) > 1e-6 && Math.abs(north - south) > 1e-6) {
                  return { west: west, east: east, south: south, north: north, crsType: 'EPSG:3857' };
                }
              }
            }
          }
        } catch (_) {}

        // 2. Fontes com bounds específicos (ignorando o default global [-180..180, -85..85] do MapLibre)
        if (typeof map.getStyle === 'function') {
          const style = map.getStyle();
          if (style && style.sources && typeof style.sources === 'object') {
            const srcs = Object.values(style.sources);
            for (let i = 0; i < srcs.length; i++) {
              const s = srcs[i];
              if (s && s.bounds) {
                const parsedSrc = parseBoundsLike(s.bounds);
                if (
                  parsedSrc &&
                  !(
                    Math.abs(parsedSrc.east - parsedSrc.west) >= 350 &&
                    Math.abs(parsedSrc.north - parsedSrc.south) >= 160
                  )
                ) {
                  return { ...parsedSrc, crsType: 'EPSG:3857' };
                }
              }
            }
          }
        }
        if (typeof map.getMaxBounds === 'function') {
          const mb = parseBoundsLike(map.getMaxBounds());
          if (mb) return { ...mb, crsType: 'EPSG:3857' };
        }
        return { west: -180, east: 180, south: -85.051129, north: 85.051129, crsType: 'EPSG:3857' };
      }
    } catch (_) {}
    return undefined;
  }

  window.__glmApi = {
    __version: BRIDGE_VERSION,
    __dispose() {
      const snapshot = {
        lastPos: lastPos,
        currentIconDataUrl: currentIconDataUrl,
        currentAnchorBottom: currentAnchorBottom,
        proximityRadiusVisible: proximityRadiusVisible,
        proximityRadiusDistance: proximityRadiusDistance,
        proximityDeltaMapX: proximityDeltaMapX,
        proximityDeltaMapY: proximityDeltaMapY,
        proximityActiveColor: proximityActiveColor,
        keepIconVisibleEnabled: keepIconVisibleEnabled
      };
      if (autoPanWatchTimer) { clearInterval(autoPanWatchTimer); autoPanWatchTimer = null; }
      if (recheckTimer) { clearTimeout(recheckTimer); recheckTimer = null; }
      if (postPanVerifyTimer) { clearTimeout(postPanVerifyTimer); postPanVerifyTimer = null; }
      if (windowListenersBound) {
        windowListenersBound = false;
        window.removeEventListener('pointerup', releaseUserMapDrag, true);
        window.removeEventListener('mouseup', releaseUserMapDrag, true);
        window.removeEventListener('pointercancel', releaseUserMapDrag, true);
        window.removeEventListener('blur', releaseUserMapDrag);
        window.removeEventListener('resize', onWindowResize);
        document.removeEventListener('click', onDocumentClickRecheck, true);
      }
      try { if (leafletMarker && leafletMarker.remove) leafletMarker.remove(); } catch (_) {}
      try { if (leafletCustomEl && leafletCustomEl.remove) leafletCustomEl.remove(); } catch (_) {}
      try { if (mapboxMarker && mapboxMarker.remove) mapboxMarker.remove(); } catch (_) {}
      try { if (mapboxCustomEl && mapboxCustomEl.remove) mapboxCustomEl.remove(); } catch (_) {}
      leafletMarker = null;
      leafletCustomEl = null;
      mapboxMarker = null;
      mapboxCustomEl = null;
      cachedMapDataIndex = null;
      savedBulkUnmarkView = null;
      return snapshot;
    },
    async getEngineInfo() {
      try {
        let detected = detectMapEngine();
        if (!detected && window.L) {
          await new Promise((r) => setTimeout(r, 40));
          detected = detectMapEngine();
        }
        if (!detected) {
          return { detected: false, engine: 'none', diagnostic: buildDiagnostic() };
        }
        const mapBounds = extractMapBounds(detected);
        try {
          const c = detected.map.getCenter();
          return {
            detected: true,
            engine: detected.engine,
            center: { mapX: Number(c.lng), mapY: Number(c.lat) },
            mapBounds
          };
        } catch (_) {
          return { detected: true, engine: detected.engine, mapBounds };
        }
      } catch (err) {
        return {
          detected: false,
          engine: 'none',
          diagnostic: 'ERR: ' + (err && err.message ? err.message : String(err)) + ' | ' + buildDiagnostic()
        };
      }
    },

    updateMarker(p) {
      if (p.iconDataUrl) currentIconDataUrl = p.iconDataUrl;
      if (typeof p.anchorBottom === 'boolean') currentAnchorBottom = p.anchorBottom;
      if (typeof p.radiusVisible === 'boolean') proximityRadiusVisible = p.radiusVisible;
      if (typeof p.radiusDistance === 'number' && Number.isFinite(p.radiusDistance)) {
        proximityRadiusDistance = Math.max(5, p.radiusDistance);
      }
      if (typeof p.deltaMapX === 'number' && Number.isFinite(p.deltaMapX)) {
        proximityDeltaMapX = Math.max(0, p.deltaMapX);
      }
      if (typeof p.deltaMapY === 'number' && Number.isFinite(p.deltaMapY)) {
        proximityDeltaMapY = Math.max(0, p.deltaMapY);
      }
      if (typeof p.radiusColor === 'string') proximityActiveColor = p.radiusColor;
      if (typeof p.keepIconVisible === 'boolean') keepIconVisibleEnabled = p.keepIconVisible;
      if (isMarkerDragging) {
        lastPos = { mapX: p.mapX, mapY: p.mapY, angle: p.angle };
        return true;
      }
      const detected = detectMapEngine();
      if (!detected) return false;
      lastPos = { mapX: p.mapX, mapY: p.mapY, angle: p.angle };
      const ok = detected.engine === 'leaflet'
        ? ensureLeafletMarker(detected.map, p)
        : ensureMapboxMarker(detected.map, p);
      if (ok && keepIconVisibleEnabled) {
        ensureMarkerVisibleIfNeeded(detected, lastPos, false);
      }
      return ok;
    },

    setKeepIconVisible(p) {
      const enabled = typeof p === 'object' && p !== null ? !!p.enabled : !!p;
      keepIconVisibleEnabled = enabled;
      lastAutoPanAttempt = null;
      autoPanBusyUntil = 0;
      userMapInteractUntil = 0;
      isUserDraggingMap = false;
      // Arma o timer de acompanhamento mesmo antes da engine estar detectada
      ensureGlobalBridgeListeners();
      const detected = detectMapEngine();
      if (detected && detected.map) {
        ensureAutoPanInteractBound(detected.map);
        if (keepIconVisibleEnabled && lastPos && !isMarkerDragging) {
          ensureMarkerVisibleIfNeeded(detected, lastPos, true);
        }
      }
      return keepIconVisibleEnabled || !!detected;
    },

    setProximityRadius(p) {
      if (!p || typeof p !== 'object') return false;
      if (typeof p.visible === 'boolean') proximityRadiusVisible = p.visible;
      if (typeof p.radiusDistance === 'number' && Number.isFinite(p.radiusDistance)) {
        proximityRadiusDistance = Math.max(5, Math.min(5000, p.radiusDistance));
      }
      if (typeof p.deltaMapX === 'number' && Number.isFinite(p.deltaMapX)) {
        proximityDeltaMapX = Math.max(0, p.deltaMapX);
      }
      if (typeof p.deltaMapY === 'number' && Number.isFinite(p.deltaMapY)) {
        proximityDeltaMapY = Math.max(0, p.deltaMapY);
      }
      if ('activeColor' in p) {
        proximityActiveColor = typeof p.activeColor === 'string' ? p.activeColor : '';
      }
      const detected = detectMapEngine();
      if (detected && detected.map) {
        ensureMapRecheckBound(detected.map);
      }
      syncEmbeddedRadiusElements();
      return !!detected;
    },

    setIcon(p) {
      currentIconDataUrl = p.iconDataUrl || '';
      currentAnchorBottom = !!p.anchorBottom;
      const detected = detectMapEngine();
      if (leafletMarker && window.L) {
        const anchorKey = (currentAnchorBottom ? '1' : '0') + '|' + (currentIconDataUrl ? 'img' : 'dot');
        if (anchorKey !== lastLeafletAnchorKey) {
          lastLeafletAnchorKey = anchorKey;
          leafletMarker.setIcon(buildLeafletIcon(window.L, lastPos && lastPos.angle));
        }
        syncLeafletMarkerDom(lastPos && lastPos.angle);
      }
      if (leafletCustomEl) {
        leafletCustomEl.style.marginTop = currentAnchorBottom ? '-36px' : '-18px';
      }
      if (leafletCustomImg && currentIconDataUrl) {
        leafletCustomImg.src = currentIconDataUrl;
      }
      if (mapboxMarker && lastPos && detected && detected.engine === 'mapbox') {
        ensureMapboxMarker(detected.map, lastPos);
      } else if (mapboxImgEl && currentIconDataUrl) {
        mapboxImgEl.src = currentIconDataUrl;
      }
      if (mapboxCustomEl) {
        mapboxCustomEl.style.transform = 'translate(-50%,' + (currentAnchorBottom ? '-100%' : '-50%') + ')';
      }
      if (mapboxCustomImg && currentIconDataUrl) {
        mapboxCustomImg.src = currentIconDataUrl;
      }
      syncEmbeddedRadiusElements();
      return true;
    },

    plotAtCenter(p) {
      if (p.iconDataUrl) currentIconDataUrl = p.iconDataUrl;
      currentAnchorBottom = !!p.anchorBottom;
      if (typeof p.keepIconVisible === 'boolean') keepIconVisibleEnabled = p.keepIconVisible;
      const detected = detectMapEngine();
      if (!detected) return false;
      const c = detected.map.getCenter();
      return this.updateMarker({
        mapX: Number(c.lng),
        mapY: Number(c.lat),
        radiusVisible: p.radiusVisible,
        radiusDistance: p.radiusDistance,
        deltaMapX: p.deltaMapX,
        deltaMapY: p.deltaMapY,
        keepIconVisible: p.keepIconVisible
      });
    },

    centerPlayer() {
      if (!lastPos) return false;
      const detected = detectMapEngine();
      if (!detected) return false;
      if (detected.engine === 'leaflet') {
        detected.map.flyTo
          ? detected.map.flyTo([lastPos.mapY, lastPos.mapX], detected.map.getZoom())
          : detected.map.setView([lastPos.mapY, lastPos.mapX]);
        return true;
      }
      if (detected.map.flyTo) {
        detected.map.flyTo({ center: [lastPos.mapX, lastPos.mapY] });
        return true;
      }
      return false;
    },

    findNearbyMarkers(opts) {
      const detected = detectMapEngine();
      if (!detected) return [];
      const map = detected.map;
      if (opts && typeof opts.radiusDistance === 'number' && Number.isFinite(opts.radiusDistance)) {
        proximityRadiusDistance = Math.max(5, opts.radiusDistance);
      }
      if (opts && typeof opts.deltaMapX === 'number' && Number.isFinite(opts.deltaMapX)) {
        proximityDeltaMapX = Math.max(0, opts.deltaMapX);
      }
      if (opts && typeof opts.deltaMapY === 'number' && Number.isFinite(opts.deltaMapY)) {
        proximityDeltaMapY = Math.max(0, opts.deltaMapY);
      }
      const onlyActive = !(opts && opts.onlyActive === false);
      const mapX = Number(opts && opts.mapX);
      const mapY = Number(opts && opts.mapY);
      if (!Number.isFinite(mapX) || !Number.isFinite(mapY)) return [];

      const radiusDistUnits = Math.max(5, Number(proximityRadiusDistance) || 120);
      const circle = getRenderedCircleGeometry(detected, { mapX: mapX, mapY: mapY });
      if (!circle) return [];
      const container = circle.container;
      const containerRect = circle.containerRect;
      const radiusPx = circle.radiusPx;
      const circleCx = circle.cx;
      const circleCy = circle.cy;
      const cssScaleX = circle.cssScaleX;
      const cssScaleY = circle.cssScaleY;
      const avgCssScale = (cssScaleX + cssScaleY) / 2;

      function averageRgbaBytes(data) {
        if (!data || !data.length) return null;
        let sr = 0, sg = 0, sb = 0, sCount = 0;
        let ar = 0, ag = 0, ab = 0, aCount = 0;
        for (let k = 0; k <= data.length - 4; k += 4) {
          const a = data[k + 3];
          if (a <= 85) continue;
          const dr = data[k], dg = data[k + 1], db = data[k + 2];
          if ((dr > 238 && dg > 238 && db > 238) || (dr < 18 && dg < 18 && db < 18)) continue;
          ar += dr; ag += dg; ab += db; aCount++;
          const maxC = Math.max(dr, dg, db);
          const minC = Math.min(dr, dg, db);
          if (maxC - minC >= 28) {
            sr += dr; sg += dg; sb += db; sCount++;
          }
        }
        if (sCount >= 4) {
          return 'rgb(' + Math.round(sr / sCount) + ', ' + Math.round(sg / sCount) + ', ' + Math.round(sb / sCount) + ')';
        }
        if (aCount > 0) {
          return 'rgb(' + Math.round(ar / aCount) + ', ' + Math.round(ag / aCount) + ', ' + Math.round(ab / aCount) + ')';
        }
        return null;
      }

      function extractDomColor(el) {
        try {
          const cs = getComputedStyle(el);
          const candidates = [cs.borderTopColor, cs.backgroundColor, cs.color];
          for (let i = 0; i < candidates.length; i++) {
            const norm = normalizeColor(candidates[i]);
            if (norm) return norm;
          }
          const svgShape = el.querySelector('svg path, svg circle, svg rect, svg polygon');
          if (svgShape) {
            const scs = getComputedStyle(svgShape);
            const sNorm =
              normalizeColor(scs.fill) ||
              normalizeColor(scs.stroke) ||
              normalizeColor(svgShape.getAttribute('fill')) ||
              normalizeColor(svgShape.getAttribute('stroke'));
            if (sNorm) return sNorm;
          }
          const img = el.tagName === 'IMG' ? el : el.querySelector('img');
          if (img && img.complete && img.naturalWidth > 0) {
            try {
              const cv = document.createElement('canvas');
              cv.width = 16;
              cv.height = 16;
              const ctx = cv.getContext('2d');
              if (ctx) {
                ctx.drawImage(img, 0, 0, 16, 16);
                const rgb = averageRgbaBytes(ctx.getImageData(0, 0, 16, 16).data);
                if (rgb) return rgb;
              }
            } catch (_) {}
          }
        } catch (_) {}
        return null;
      }

      function resolveGlPaintColor(val, props) {
        if (!val) return null;
        if (typeof val === 'string') return normalizeColor(val);
        if (Array.isArray(val)) {
          if (val[0] === 'get' && typeof val[1] === 'string' && props && props[val[1]]) {
            return normalizeColor(String(props[val[1]]));
          }
          if (val[0] === 'to-color' && Array.isArray(val[1])) {
            return resolveGlPaintColor(val[1], props);
          }
          return null;
        }
        if (typeof val === 'object' && typeof val.r === 'number' && typeof val.g === 'number' && typeof val.b === 'number') {
          const mult = val.r <= 1 && val.g <= 1 && val.b <= 1 ? 255 : 1;
          return normalizeColor(
            'rgb(' + Math.round(val.r * mult) + ', ' + Math.round(val.g * mult) + ', ' + Math.round(val.b * mult) + ')'
          );
        }
        return null;
      }

      function extractGlSpriteColor(glMap, iconId) {
        if (!iconId || typeof iconId !== 'string') return null;
        if (spriteColorCache.has(iconId)) return spriteColorCache.get(iconId);
        let resolved = null;
        try {
          let imgEntry = typeof glMap.getImage === 'function' ? glMap.getImage(iconId) : null;
          if (!imgEntry && glMap.style && glMap.style.imageManager && glMap.style.imageManager.images) {
            imgEntry = glMap.style.imageManager.images[iconId];
          }
          if (imgEntry && !imgEntry.sdf) {
            const rawData =
              (imgEntry.data && imgEntry.data.data) ||
              (imgEntry.data && typeof imgEntry.data.length === 'number' ? imgEntry.data : null);
            if (rawData && typeof rawData.length === 'number') {
              resolved = averageRgbaBytes(rawData);
            } else if (imgEntry.data && imgEntry.data.width > 0 && imgEntry.data.height > 0) {
              const cv = document.createElement('canvas');
              cv.width = 16;
              cv.height = 16;
              const ctx = cv.getContext('2d');
              if (ctx) {
                ctx.drawImage(imgEntry.data, 0, 0, 16, 16);
                resolved = averageRgbaBytes(ctx.getImageData(0, 0, 16, 16).data);
              }
            }
          }
        } catch (_) {}
        spriteColorCache.set(iconId, resolved);
        return resolved;
      }

      function lookupMapDataMeta(props, fId, lngLat) {
        try {
          const idx = getMapDataIndex();
          if (!idx) return null;
          const p = props || {};
          let locId = p.id ?? p.location_id ?? p.locationId ?? fId;
          let loc = locId !== undefined && locId !== null ? idx.locById.get(String(locId)) || null : null;

          if (!loc && Array.isArray(lngLat) && Number.isFinite(lngLat[0]) && Number.isFinite(lngLat[1]) && idx.locList.length > 0) {
            const targetLng = lngLat[0];
            const targetLat = lngLat[1];
            let best = null;
            let bestDist = Infinity;
            for (let i = 0; i < idx.locList.length; i++) {
              const cand = idx.locList[i];
              const dLng = cand.lng - targetLng;
              const dLat = cand.lat - targetLat;
              if (Math.abs(dLng) > 0.015 || Math.abs(dLat) > 0.015) continue;
              const d = dLng * dLng + dLat * dLat;
              if (d < bestDist) {
                bestDist = d;
                best = cand.loc;
              }
            }
            if (best && bestDist <= 0.000225) {
              loc = best;
              locId = best.id ?? locId;
            }
          }

          let catId = (loc && loc.category_id) ?? p.category_id ?? p.categoryId ?? p.category;
          const spriteRef = p.icon || p.marker || p.pin || p.icon_image || p.iconImage || null;
          if ((catId === undefined || catId === null) && spriteRef && idx.spriteToCatId) {
            catId = idx.spriteToCatId.get(String(spriteRef)) ?? null;
          }
          const cat = catId !== undefined && catId !== null ? idx.catById.get(String(catId)) || null : null;
          const resolvedId = (loc && loc.id) ?? locId ?? null;
          const isFound = isLocationMarkedFound(idx.md, resolvedId);
          const isVisibleCat = isCategoryCurrentlyVisible(catId, idx);
          const catColor = resolveCategoryColor(cat, idx);
          const headOffsetPx = resolvePinHeadOffsetPx(idx, catId, spriteRef, detected.engine);

          return {
            id: resolvedId,
            categoryId: catId ?? null,
            title: sanitizeMarkerLabel((loc && (loc.title || loc.name)) || (cat && (cat.title || cat.name))),
            categoryTitle: sanitizeMarkerLabel(cat && (cat.title || cat.name)),
            color: catColor || (loc && loc.color) || null,
            found: isFound,
            categoryVisible: isVisibleCat,
            headOffsetPx: headOffsetPx
          };
        } catch (_) {
          return null;
        }
      }

      function stripHtmlText(raw) {
        if (!raw || typeof raw !== 'string') return '';
        return raw.replace(/<[^>]*>/g, ' ').replace(/\\s+/g, ' ').trim();
      }

      function isPlayerOwnedElement(el) {
        if (!el) return true;
        if (
          el === leafletCustomEl ||
          el === mapboxCustomEl ||
          el === leafletRadiusEl ||
          el === mapboxRadiusEl
        ) {
          return true;
        }
        try {
          const lfRoot = leafletMarker && typeof leafletMarker.getElement === 'function' ? leafletMarker.getElement() : null;
          if (lfRoot && (el === lfRoot || (lfRoot.contains && lfRoot.contains(el)))) return true;
        } catch (_) {}
        try {
          const mbRoot = mapboxMarker && typeof mapboxMarker.getElement === 'function' ? mapboxMarker.getElement() : null;
          if (mbRoot && (el === mbRoot || (mbRoot.contains && mbRoot.contains(el)))) return true;
        } catch (_) {}
        if (leafletCustomEl && leafletCustomEl.contains && leafletCustomEl.contains(el)) return true;
        if (mapboxCustomEl && mapboxCustomEl.contains && mapboxCustomEl.contains(el)) return true;
        if (el.classList) {
          if (
            el.classList.contains('glm-player-pin') ||
            el.classList.contains('glm-pin-wrap') ||
            el.classList.contains('glm-player-img') ||
            el.classList.contains('glm-proximity-radius')
          ) {
            return true;
          }
        }
        if (el.closest && el.closest('.glm-player-pin')) return true;
        return false;
      }

      function extractDomElementMeta(el) {
        if (!el) return { entityId: null, label: null, color: null, collected: false };
        let entityId =
          el.getAttribute('data-id') ||
          el.getAttribute('data-location-id') ||
          el.getAttribute('data-marker-id') ||
          null;
        let rawLabel =
          el.getAttribute('title') ||
          el.getAttribute('data-original-title') ||
          el.getAttribute('aria-label') ||
          el.getAttribute('alt') ||
          el.getAttribute('data-title') ||
          el.getAttribute('data-label') ||
          el.getAttribute('data-name') ||
          el.getAttribute('data-category') ||
          null;
        let rawColor = el.getAttribute('data-color') || null;
        let collected = false;

        if (!rawLabel && el.querySelector) {
          const child = el.querySelector('[title], [data-original-title], [aria-label], img[alt], [data-title], [data-name]');
          if (child) {
            rawLabel =
              child.getAttribute('title') ||
              child.getAttribute('data-original-title') ||
              child.getAttribute('aria-label') ||
              child.getAttribute('alt') ||
              child.getAttribute('data-title') ||
              child.getAttribute('data-name') ||
              null;
          }
        }

        // Inspeciona props React se presentes no marcador DOM (comum no MapGenie)
        try {
          const keys = Object.keys(el);
          for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            if (k.startsWith('__reactProps$') || k.startsWith('__reactFiber$')) {
              let node = el[k];
              let depth = 0;
              while (node && depth < 5) {
                const rp = node.memoizedProps || node;
                if (rp && typeof rp === 'object') {
                  const locObj = rp.location || rp.marker || rp.item || rp.feature || null;
                  if (locObj && typeof locObj === 'object') {
                    if (!entityId && locObj.id !== undefined) entityId = String(locObj.id);
                    if (!rawLabel) rawLabel = locObj.title || locObj.name || locObj.label || locObj.category_title || null;
                    if (!rawColor) rawColor = locObj.color || (locObj.category && locObj.category.color) || null;
                    if (locObj.found || locObj.collected || locObj.completed) collected = true;
                  }
                  if (!entityId && rp.id !== undefined && (typeof rp.id === 'string' || typeof rp.id === 'number')) {
                    entityId = String(rp.id);
                  }
                  if (!rawLabel) {
                    rawLabel = rp.title || rp.name || rp.label || null;
                  }
                }
                node = node.return;
                depth++;
              }
              break;
            }
          }
        } catch (_) {}

        return {
          entityId: entityId,
          label: sanitizeMarkerLabel(rawLabel),
          color: rawColor ? normalizeColor(String(rawColor)) : null,
          collected: collected
        };
      }

      function isElementActive(el) {
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          const op = parseFloat(cs.opacity);
          if (Number.isFinite(op) && op <= 0.05) return false;
          const cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
          if (
            cls.includes('collected') ||
            cls.includes('found') ||
            cls.includes('completed') ||
            cls.includes('disabled') ||
            cls.includes('hidden') ||
            cls.includes('marker-cluster') ||
            cls.includes('leaflet-marker-shadow') ||
            cls.includes('popup') ||
            cls.includes('tooltip')
          ) {
            return false;
          }
          if (el.getAttribute('data-collected') === 'true' || el.getAttribute('data-found') === 'true') return false;
          if (Number.isFinite(op) && op < 0.45) return false;
          return true;
        } catch (_) {
          return true;
        }
      }

      const resultsById = new Map();
      function buildUnifiedItemKey(entityId, lng, lat, label) {
        if (entityId !== undefined && entityId !== null && String(entityId).length > 0) {
          return 'item:' + String(entityId);
        }
        if (Number.isFinite(lng) && Number.isFinite(lat)) {
          return 'coord:' + Number(lng).toFixed(4) + ',' + Number(lat).toFixed(4) + ':' + label;
        }
        return 'lbl:' + label;
      }

      function upsertResult(id, label, distPx, color) {
        const clean = sanitizeMarkerLabel(label);
        if (!clean || !id) return;
        const clampedDist = Math.max(0, distPx);
        const roundedDist = Math.round(clampedDist);
        const distanceMap = Math.max(0, Math.round((clampedDist / Math.max(1e-3, radiusPx)) * radiusDistUnits));
        const existing = resultsById.get(id);
        if (!existing) {
          resultsById.set(id, {
            id: id,
            label: clean,
            distancePx: roundedDist,
            distanceMap: distanceMap,
            color: color || null
          });
        } else {
          if (roundedDist < existing.distancePx) {
            existing.distancePx = roundedDist;
            existing.distanceMap = distanceMap;
          }
          if (clean.length > existing.label.length && existing.label.length < 18) {
            existing.label = clean;
          }
          if (!existing.color && color) existing.color = color;
        }
      }

      const dataIdx = getMapDataIndex();

      // 1. Varredura direta nas coordenadas das localizações da store/mapData (imune a cluster, colisão ou borda da viewport)
      if (dataIdx && dataIdx.locList.length > 0) {
        for (let i = 0; i < dataIdx.locList.length; i++) {
          const entry = dataIdx.locList[i];
          const loc = entry.loc;
          if (!loc) continue;
          const locId = entry.id ?? loc.id;
          const catId = loc.category_id ?? loc.categoryId ?? loc.category;
          if (onlyActive) {
            if (loc.found || loc.collected || loc.completed || loc.hidden || loc.disabled || loc.active === false) {
              continue;
            }
            if (isLocationMarkedFound(dataIdx.md, locId)) continue;
            if (!isCategoryCurrentlyVisible(catId, dataIdx)) continue;
          }
          let pt = null;
          try {
            if (detected.engine === 'leaflet' && typeof map.latLngToContainerPoint === 'function') {
              pt = map.latLngToContainerPoint([entry.lat, entry.lng]);
            } else if (typeof map.project === 'function') {
              pt = map.project([entry.lng, entry.lat]);
            }
          } catch (_) {}
          if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;

          const headOffset = resolvePinHeadOffsetPx(dataIdx, catId, loc.icon || loc.marker, detected.engine) * avgCssScale;
          const dist = computePinVisualDistance(
            circleCx,
            circleCy,
            pt.x * cssScaleX,
            pt.y * cssScaleY,
            headOffset
          );
          if (dist <= radiusPx) {
            const cat = catId !== undefined && catId !== null ? dataIdx.catById.get(String(catId)) || null : null;
            const label = sanitizeMarkerLabel(
              loc.title || loc.name || (cat && (cat.title || cat.name))
            );
            if (!label) continue;
            const rawColor = resolveCategoryColor(cat, dataIdx) || loc.color || null;
            const id = buildUnifiedItemKey(locId, entry.lng, entry.lat, label);
            upsertResult(id, label, dist, rawColor ? normalizeColor(String(rawColor)) : null);
          }
        }
      }

      const seenDomEls = new Set();

      if (detected.engine === 'leaflet' && map._layers && typeof map._layers === 'object') {
        const layers = Object.values(map._layers);
        for (let i = 0; i < layers.length; i++) {
          const lyr = layers[i];
          if (!lyr || lyr === leafletMarker || typeof lyr.getLatLng !== 'function') continue;
          if (typeof lyr.getTileUrl === 'function' || lyr._url || lyr._childCount) continue;
          const el = lyr._icon || lyr._path || null;
          if (el) {
            seenDomEls.add(el);
            if (isPlayerOwnedElement(el)) continue;
            if (onlyActive && !isElementActive(el)) continue;
          } else if (onlyActive) {
            if (!lyr._map) continue;
            const lOp = lyr.options && typeof lyr.options.opacity === 'number' ? lyr.options.opacity : 1;
            const fOp = lyr.options && typeof lyr.options.fillOpacity === 'number' ? lyr.options.fillOpacity : 1;
            if (lOp <= 0.05 && fOp <= 0.05) continue;
          }
          let ll = null;
          try { ll = lyr.getLatLng(); } catch (_) {}
          if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) continue;
          const pt = map.latLngToContainerPoint([ll.lat, ll.lng]);
          let dist;
          if (el && el.getBoundingClientRect) {
            const er = el.getBoundingClientRect();
            if (er.width > 0 && er.height > 0 && er.width <= 84 && er.height <= 84) {
              const nearX = Math.max(er.left - containerRect.left, Math.min(er.right - containerRect.left, circleCx));
              const nearY = Math.max(er.top - containerRect.top, Math.min(er.bottom - containerRect.top, circleCy));
              const centerDist = Math.hypot(
                (er.left + er.width / 2) - containerRect.left - circleCx,
                (er.top + er.height / 2) - containerRect.top - circleCy
              );
              const boxDist = Math.hypot(nearX - circleCx, nearY - circleCy);
              dist = (boxDist + centerDist) / 2;
            } else {
              dist = computePinVisualDistance(circleCx, circleCy, pt.x * cssScaleX, pt.y * cssScaleY, 22 * avgCssScale);
            }
          } else {
            dist = computePinVisualDistance(circleCx, circleCy, pt.x * cssScaleX, pt.y * cssScaleY, 22 * avgCssScale);
          }

          if (dist <= radiusPx) {
            const fProps = (lyr.feature && lyr.feature.properties) || {};
            const domMeta = el ? extractDomElementMeta(el) : { entityId: null, label: null, color: null, collected: false };
            if (onlyActive && domMeta.collected) continue;
            const meta = lookupMapDataMeta(
              fProps,
              (lyr.options && (lyr.options.id ?? lyr.options.locationId)) ?? domMeta.entityId,
              [ll.lng, ll.lat]
            );
            if (onlyActive && meta && (meta.found || meta.categoryVisible === false)) continue;
            const popupTxt = stripHtmlText(
              (lyr._tooltip && lyr._tooltip._content) ||
              (lyr._popup && typeof lyr._popup._content === 'string' ? lyr._popup._content.split(/<\\/h[1-6]>|<br/i)[0] : '')
            );
            const label =
              (meta && meta.title) ||
              sanitizeMarkerLabel(fProps.title || fProps.name || fProps.category) ||
              sanitizeMarkerLabel(lyr.options && (lyr.options.title || lyr.options.alt || lyr.options.name)) ||
              domMeta.label ||
              sanitizeMarkerLabel(popupTxt.slice(0, 64));
            if (!label) continue;

            const entityKey = (meta && meta.id) ?? fProps.id ?? domMeta.entityId ?? lyr._leaflet_id ?? null;
            const id = buildUnifiedItemKey(entityKey, ll.lng, ll.lat, label);
            const rawOptColor =
              (meta && meta.color) ||
              fProps.color ||
              (lyr.options && (lyr.options.fillColor || lyr.options.color));
            const color = normalizeColor(rawOptColor) || domMeta.color || (el ? extractDomColor(el) : null);
            upsertResult(id, label, dist, color);
          }
        }
      }

      const domSelector = detected.engine === 'leaflet'
        ? '.leaflet-marker-icon, .leaflet-interactive'
        : '.maplibregl-marker, .mapboxgl-marker';

      const domEls = container.querySelectorAll(domSelector);
      for (let i = 0; i < domEls.length; i++) {
        const el = domEls[i];
        if (seenDomEls.has(el) || isPlayerOwnedElement(el)) continue;
        const tagLower = (el.tagName || '').toLowerCase();
        if (tagLower === 'svg' || tagLower === 'polygon' || tagLower === 'polyline') continue;
        if (!isElementActive(el) && onlyActive) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.width > 84 || rect.height > 84) continue;

        const mx = (rect.left + rect.width / 2) - containerRect.left;
        const my = (rect.top + rect.height / 2) - containerRect.top;
        const tipY = (rect.bottom - 2) - containerRect.top;
        const clampedY = Math.max(my, Math.min(tipY, circleCy));
        const dist = Math.hypot(mx - circleCx, clampedY - circleCy);
        if (dist <= radiusPx) {
          const domMeta = extractDomElementMeta(el);
          if (onlyActive && domMeta.collected) continue;

          let ll = null;
          try {
            if (detected.engine === 'leaflet' && typeof map.containerPointToLatLng === 'function') {
              ll = map.containerPointToLatLng([mx / cssScaleX, my / cssScaleY]);
            } else if (typeof map.unproject === 'function') {
              ll = map.unproject([mx / cssScaleX, my / cssScaleY]);
            }
          } catch (_) {}

          const meta = lookupMapDataMeta(
            {},
            domMeta.entityId,
            ll && Number.isFinite(ll.lng) && Number.isFinite(ll.lat) ? [ll.lng, ll.lat] : null
          );
          if (onlyActive && meta && (meta.found || meta.categoryVisible === false)) continue;

          const label = (meta && meta.title) || domMeta.label;
          if (!label) continue;

          const entityKey = (meta && meta.id) ?? domMeta.entityId ?? null;
          const id = buildUnifiedItemKey(
            entityKey,
            ll && Number.isFinite(ll.lng) ? ll.lng : NaN,
            ll && Number.isFinite(ll.lat) ? ll.lat : NaN,
            label
          );
          const color =
            (meta && meta.color ? normalizeColor(String(meta.color)) : null) ||
            domMeta.color ||
            extractDomColor(el);
          upsertResult(id, label, dist, color);
        }
      }

      if (detected.engine === 'mapbox') {
        const glFeatures = [];
        if (typeof map.queryRenderedFeatures === 'function') {
          try {
            const cW = container.clientWidth || containerRect.width;
            const cH = container.clientHeight || containerRect.height;
            const pad = circle.projRadiusPx + 56;
            const minBx = Math.max(0, circle.projCx - pad);
            const minBy = Math.max(0, circle.projCy - pad);
            const maxBx = Math.min(cW, circle.projCx + pad);
            const maxBy = Math.min(cH, circle.projCy + pad);
            if (maxBx > minBx && maxBy > minBy) {
              const rendered = map.queryRenderedFeatures([[minBx, minBy], [maxBx, maxBy]]) || [];
              for (let r = 0; r < rendered.length; r++) glFeatures.push(rendered[r]);
            }
          } catch (_) {}
        }
        // Complementa com querySourceFeatures quando não há store global de locations (cobre itens ocultados por colisão/borda)
        if ((!dataIdx || dataIdx.locList.length === 0) && typeof map.querySourceFeatures === 'function' && typeof map.getStyle === 'function') {
          try {
            const style = map.getStyle();
            const srcNames = style && style.sources ? Object.keys(style.sources) : [];
            for (let s = 0; s < srcNames.length; s++) {
              const sName = srcNames[s];
              const sDef = style.sources[sName];
              if (!sDef || sDef.type !== 'geojson') continue;
              const srcFeats = map.querySourceFeatures(sName) || [];
              for (let sf = 0; sf < srcFeats.length; sf++) glFeatures.push(srcFeats[sf]);
            }
          } catch (_) {}
        }

        for (let i = 0; i < glFeatures.length; i++) {
          try {
            const f = glFeatures[i];
            if (!f || !f.geometry || f.geometry.type !== 'Point' || !Array.isArray(f.geometry.coordinates)) continue;
            const props = f.properties || {};
            const layer = f.layer || {};
            const layout = layer.layout || {};

            if (props.cluster || props.point_count) continue;

            const hasIconLayout = !!layout['icon-image'];
            const hasTextLayout = !!layout['text-field'];
            const hasItemMeta = !!(
              props.id !== undefined ||
              props.category ||
              props.category_id ||
              props.categoryId ||
              props.location_id ||
              props.locationId ||
              props.icon ||
              props.markerColor ||
              props.item
            );
            if (layer.type === 'symbol' && hasTextLayout && !hasIconLayout && !hasItemMeta) {
              continue;
            }
            const layerIdLower = String(layer.id || '').toLowerCase();
            if (
              !hasItemMeta &&
              (layerIdLower.includes('road') ||
                layerIdLower.includes('street') ||
                layerIdLower.includes('highway') ||
                layerIdLower.includes('place') ||
                layerIdLower.includes('district') ||
                layerIdLower.includes('neighborhood') ||
                layerIdLower.includes('region') ||
                layerIdLower.includes('label') ||
                layerIdLower.includes('water') ||
                layerIdLower.includes('boundary') ||
                layerIdLower.includes('background'))
            ) {
              continue;
            }

            const coords = f.geometry.coordinates;
            const meta = lookupMapDataMeta(props, f.id, coords);

            if (onlyActive) {
              if (
                props.collected === true ||
                props.collected === 'true' ||
                props.isCollected === true ||
                props.found === true ||
                props.found === 'true' ||
                props.isFound === true ||
                props.completed === true ||
                props.isCompleted === true ||
                props.checked === true ||
                props.done === true ||
                props.dimmed === true ||
                props.hidden === true ||
                props.disabled === true ||
                props.active === false
              ) {
                continue;
              }
              if (meta && (meta.found || meta.categoryVisible === false)) continue;
              if (
                f.state &&
                (f.state.collected ||
                  f.state.found ||
                  f.state.completed ||
                  f.state.checked ||
                  f.state.done ||
                  f.state.dimmed ||
                  f.state.inactive ||
                  f.state.disabled ||
                  f.state.hidden)
              ) {
                continue;
              }
              if (layout.visibility === 'none') continue;
              if (typeof props.opacity === 'number' && props.opacity < 0.45) continue;
              if (typeof props.alpha === 'number' && props.alpha < 0.45) continue;
            }

            const pt = map.project([coords[0], coords[1]]);
            const headOffset = ((meta && meta.headOffsetPx) || 0) * avgCssScale;
            const dist = computePinVisualDistance(
              circleCx,
              circleCy,
              pt.x * cssScaleX,
              pt.y * cssScaleY,
              headOffset
            );
            if (dist <= radiusPx) {
              const rawLabel =
                (meta && meta.title) ||
                props.title ||
                props.name ||
                props.label ||
                props.category_title ||
                (meta && meta.categoryTitle) ||
                props.category ||
                (hasItemMeta ? props.icon : null) ||
                props.type ||
                null;
              const label = sanitizeMarkerLabel(rawLabel);
              if (!label) continue;

              const entityKey =
                (meta && meta.id) ??
                props.id ??
                props.location_id ??
                props.locationId ??
                f.id ??
                null;
              const id = buildUnifiedItemKey(entityKey, coords[0], coords[1], label);

              const paint = layer.paint || {};
              let color =
                resolveGlPaintColor(props.color || props.markerColor || props.hexColor || (meta && meta.color), props) ||
                resolveGlPaintColor(paint['circle-color'], props) ||
                resolveGlPaintColor(paint['circle-stroke-color'], props) ||
                resolveGlPaintColor(paint['icon-color'], props) ||
                resolveGlPaintColor(paint['text-color'], props);
              if (!color) {
                let iconId =
                  props.icon_image ||
                  props.iconImage ||
                  props.iconId ||
                  props.sprite ||
                  props.icon ||
                  props.marker ||
                  props.pin ||
                  null;
                const layoutIcon = layout['icon-image'];
                if (!iconId && layoutIcon) {
                  if (typeof layoutIcon === 'string') {
                    iconId = layoutIcon.replace(/\\{([^}]+)\\}/g, function(_, k) {
                      return props[k] !== undefined ? String(props[k]) : '';
                    });
                  } else if (typeof layoutIcon === 'object' && typeof layoutIcon.name === 'string') {
                    iconId = layoutIcon.name;
                  } else if (Array.isArray(layoutIcon) && layoutIcon[0] === 'get' && typeof layoutIcon[1] === 'string') {
                    iconId = props[layoutIcon[1]] || null;
                  }
                }
                if (iconId) {
                  color = extractGlSpriteColor(map, String(iconId));
                }
              }
              upsertResult(id, label, dist, color);
            }
          } catch (_) {}
        }
      }

      const results = Array.from(resultsById.values());
      results.sort((a, b) => a.distancePx - b.distancePx);
      return results.slice(0, 12);
    },

    detectSiteProvider() {
      const href = (location.href || '').toLowerCase();
      const host = (location.hostname || '').toLowerCase();
      if (host.includes('mapgenie.io') || href.includes('mapgenie.io')) return 'mapgenie';
      if (host.includes('jeanropke.github.io') || href.includes('jeanropke.github.io')) return 'jeanropke';
      if (window.mapData && window.store) return 'mapgenie';
      return 'unknown';
    },

    getMarkedLocationsSummary(opts) {
      const provider = this.detectSiteProvider();
      const onlyVisible = !!(opts && opts.onlyVisibleCategories);
      const items = [];

      if (provider === 'mapgenie') {
        const idx = getMapDataIndex();
        const seen = new Set();
        if (idx && Array.isArray(idx.locList)) {
          for (let i = 0; i < idx.locList.length; i++) {
            const entry = idx.locList[i];
            const id = entry.id || (entry.loc && entry.loc.id);
            if (id === undefined || id === null) continue;
            const key = String(id);
            if (seen.has(key)) continue;
            if (!isLocationMarkedFound(idx.md, key, entry.loc)) continue;
            const catId = entry.loc ? (entry.loc.category_id ?? entry.loc.categoryId) : null;
            if (onlyVisible && !isCategoryCurrentlyVisible(catId, idx)) continue;
            seen.add(key);
            const title =
              sanitizeMarkerLabel(entry.loc && (entry.loc.title || entry.loc.name)) ||
              ('Marcacao #' + key);
            items.push({
              provider: 'mapgenie',
              id: key,
              title: title,
              lat: entry.lat,
              lng: entry.lng
            });
          }
        }
        let diagnostic = '';
        if (items.length === 0) {
          try {
            const st = getStoreStateSafe();
            diagnostic = JSON.stringify({
              locCount: idx && Array.isArray(idx.locList) ? idx.locList.length : -1,
              hasStore: !!st,
              storeKeys: st ? Object.keys(st).slice(0, 12) : [],
              userKeys: st && st.user ? Object.keys(st.user).slice(0, 12) : [],
              winUserKeys: window.user ? Object.keys(window.user).slice(0, 12) : []
            });
          } catch (_) {}
        }
        return { provider: 'mapgenie', total: items.length, items: items, diagnostic: diagnostic };
      }

      if (provider === 'jeanropke') {
        try {
          const skipExact = new Set(['language', 'lang', 'theme', 'settings', 'zoom', 'center', 'filters']);
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || k.startsWith('__glm')) continue;
            const lower = k.toLowerCase();
            if (skipExact.has(lower)) continue;
            const raw = localStorage.getItem(k);
            if (!raw) continue;

            if (
              lower.includes('collected') ||
              lower.includes('completed') ||
              lower.includes('found')
            ) {
              if (raw.startsWith('[') || raw.startsWith('{')) {
                try {
                  const parsed = JSON.parse(raw);
                  if (Array.isArray(parsed)) {
                    for (let j = 0; j < parsed.length; j++) {
                      const itemKey = String(parsed[j]);
                      items.push({
                        provider: 'jeanropke',
                        id: 'arr::' + k + '::' + itemKey,
                        title: itemKey,
                        storageKey: k,
                        itemKey: itemKey
                      });
                    }
                    continue;
                  }
                  if (parsed && typeof parsed === 'object') {
                    const keys = Object.keys(parsed);
                    for (let j = 0; j < keys.length; j++) {
                      const itemKey = keys[j];
                      if (parsed[itemKey]) {
                        items.push({
                          provider: 'jeanropke',
                          id: 'obj::' + k + '::' + itemKey,
                          title: itemKey,
                          storageKey: k,
                          itemKey: itemKey
                        });
                      }
                    }
                    continue;
                  }
                } catch (_) {}
              }
            }

            if (
              (/^(sa|vc|gta3|gta|lcs|vcs|rdo|gtao)_[a-z0-9_]+_[0-9a-f]{6,}$/i.test(k) ||
                lower.startsWith('collected.')) &&
              (raw === 'true' || raw === '1' || /^\\d{10,13}$/.test(raw))
            ) {
              items.push({
                provider: 'jeanropke',
                id: 'ls::' + k,
                title: k,
                storageKey: k
              });
            }
          }
        } catch (_) {}
        return { provider: 'jeanropke', total: items.length, items: items };
      }

      return { provider: provider, total: 0, items: [] };
    },

    prepareBulkUnmark() {
      const provider = this.detectSiteProvider();
      savedBulkUnmarkView = null;
      if (provider !== 'mapgenie') {
        return { provider: provider, toggledHideFound: false };
      }

      try {
        const detected = detectMapEngine();
        const map = (detected && detected.map) || mapboxMap || leafletMap;
        const engine =
          (detected && detected.engine) || (mapboxMap ? 'mapbox' : leafletMap ? 'leaflet' : 'none');
        if (map && engine !== 'none' && typeof map.getCenter === 'function' && typeof map.getZoom === 'function') {
          const c = map.getCenter();
          const z = Number(map.getZoom());
          if (c && Number.isFinite(Number(c.lng)) && Number.isFinite(Number(c.lat)) && Number.isFinite(z)) {
            savedBulkUnmarkView = {
              engine: engine,
              lng: Number(c.lng),
              lat: Number(c.lat),
              zoom: z
            };
          }
        }
      } catch (_) {}

      try {
        const labels = document.querySelectorAll('label');
        for (let i = 0; i < labels.length; i++) {
          const lbl = labels[i];
          const text = (lbl.textContent || '').trim().toLowerCase();
          if (text.startsWith('hide found')) {
            const forId = lbl.getAttribute('for');
            const input = forId
              ? document.getElementById(forId)
              : lbl.querySelector('input[type="checkbox"]');
            if (input && input.checked) {
              lbl.click();
              return { provider: 'mapgenie', toggledHideFound: true };
            }
          }
        }
      } catch (_) {}
      return { provider: 'mapgenie', toggledHideFound: false };
    },

    async prepareMarkerForClick(item) {
      if (!item || item.provider !== 'mapgenie') {
        return { status: 'error', error: 'Item invalido para MapGenie.' };
      }

      const idx = getMapDataIndex();
      if (idx && !isLocationMarkedFound(idx.md, item.id)) {
        return { status: 'skipped' };
      }

      const detected = detectMapEngine();
      const map = (detected && detected.map) || mapboxMap || leafletMap;
      const engine =
        (detected && detected.engine) || (mapboxMap ? 'mapbox' : leafletMap ? 'leaflet' : 'none');
      if (!map || engine === 'none') {
        return { status: 'error', error: 'Instancia do mapa do MapGenie nao detectada.' };
      }

      const closeBtns = document.querySelectorAll(
        '.maplibregl-popup-close-button, .mapboxgl-popup-close-button, .leaflet-popup-close-button'
      );
      for (let i = 0; i < closeBtns.length; i++) {
        if (typeof closeBtns[i].click === 'function') {
          closeBtns[i].click();
        }
      }

      const lng = Number(item.lng);
      const lat = Number(item.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        return { status: 'error', error: 'Coordenadas invalidas para o marcador.' };
      }

      if (engine === 'mapbox' && typeof map.jumpTo === 'function') {
        const currZoom = typeof map.getZoom === 'function' ? Number(map.getZoom()) : 15;
        const maxZ = typeof map.getMaxZoom === 'function' ? Number(map.getMaxZoom()) : NaN;
        const targetZoom = Number.isFinite(maxZ)
          ? Math.min(Math.max(currZoom, Math.min(16, maxZ)), maxZ)
          : Math.max(currZoom, 15);
        map.jumpTo({ center: [lng, lat], zoom: targetZoom });
      } else if (engine === 'leaflet' && typeof map.setView === 'function') {
        const currZoom = typeof map.getZoom === 'function' ? Number(map.getZoom()) : 4;
        const maxZ = typeof map.getMaxZoom === 'function' ? Number(map.getMaxZoom()) : NaN;
        const targetZoom = Number.isFinite(maxZ)
          ? Math.min(Math.max(currZoom, Math.min(5, maxZ)), maxZ)
          : Math.max(currZoom, 4);
        map.setView([lat, lng], targetZoom, { animate: false });
      }

      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise((r) => setTimeout(r, 170));

      const targetEl =
        engine === 'leaflet' && typeof map.getContainer === 'function'
          ? map.getContainer()
          : typeof map.getCanvas === 'function'
            ? map.getCanvas()
            : null;
      if (!targetEl) {
        return { status: 'error', error: 'Container/canvas do mapa nao encontrado.' };
      }

      const rect = targetEl.getBoundingClientRect();
      const pt =
        engine === 'leaflet' && typeof map.latLngToContainerPoint === 'function'
          ? map.latLngToContainerPoint([lat, lng])
          : typeof map.project === 'function'
            ? map.project([lng, lat])
            : { x: rect.width / 2, y: rect.height / 2 };

      const baseX = rect.left + Number(pt.x);
      const baseY = rect.top + Number(pt.y);
      const minX = Math.max(4, Math.ceil(rect.left + 4));
      const maxX = Math.min(window.innerWidth - 4, Math.floor(rect.right - 4));
      const minY = Math.max(4, Math.ceil(rect.top + 4));
      const maxY = Math.min(window.innerHeight - 4, Math.floor(rect.bottom - 4));

      const clampPt = (vx, vy) => ({
        x: Math.max(minX, Math.min(maxX, Math.round(vx))),
        y: Math.max(minY, Math.min(maxY, Math.round(vy)))
      });

      const points = [];
      const seen = new Set();
      const pushPt = (vx, vy) => {
        const p = clampPt(vx, vy);
        const key = p.x + ',' + p.y;
        if (!seen.has(key)) {
          seen.add(key);
          points.push(p);
        }
      };

      // Se houver pino DOM visivel proximo a coordenada, prioriza o centro exato dele
      try {
        const domMarkers = document.querySelectorAll(
          '.maplibregl-marker, .mapboxgl-marker, .leaflet-marker-icon'
        );
        let bestDist = 48;
        let bestCenter = null;
        for (let i = 0; i < domMarkers.length; i++) {
          const el = domMarkers[i];
          if (el.getAttribute('data-glm-marker') === '1') continue;
          const mr = el.getBoundingClientRect();
          if (mr.width < 4 || mr.height < 4) continue;
          const cx = mr.left + mr.width / 2;
          const cy = mr.top + mr.height / 2;
          const d = Math.hypot(cx - baseX, cy - (baseY - 12));
          if (d < bestDist) {
            bestDist = d;
            bestCenter = { x: cx, y: cy };
          }
        }
        if (bestCenter) {
          pushPt(bestCenter.x, bestCenter.y);
        }
      } catch (_) {}

      // Pinos do MapGenie tem ancora 'bottom', entao o corpo do pino fica ~16-24px acima de pt.y
      pushPt(baseX, baseY - 16);
      pushPt(baseX, baseY - 24);
      pushPt(baseX, baseY);
      pushPt(baseX, baseY - 8);

      return { status: 'ready', points: points };
    },

    getPopupFoundToggleTarget() {
      const popupSelector =
        '.maplibregl-popup-content, .mapboxgl-popup-content, .leaflet-popup-content';
      const popups = document.querySelectorAll(popupSelector);
      let popupRoot = null;
      let checkbox = null;
      for (let i = popups.length - 1; i >= 0; i--) {
        const cb = popups[i].querySelector('input#found-checkbox');
        if (cb) {
          popupRoot = popups[i];
          checkbox = cb;
          break;
        }
      }
      if (!checkbox || !popupRoot) {
        return { open: false, checked: false, x: 0, y: 0 };
      }

      const clickTarget =
        popupRoot.querySelector('label[for="found-checkbox"]') ||
        popupRoot.querySelector('.marker-button-fancy .custom-control-label') ||
        checkbox.parentElement ||
        checkbox;

      if (clickTarget && typeof clickTarget.scrollIntoView === 'function') {
        try {
          clickTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (_) {}
      }

      const r = clickTarget.getBoundingClientRect();
      if (!r || r.width < 2 || r.height < 2) {
        return { open: true, checked: Boolean(checkbox.checked), x: 0, y: 0, noRect: true };
      }

      return {
        open: true,
        checked: Boolean(checkbox.checked),
        x: Math.max(4, Math.min(window.innerWidth - 4, Math.round(r.left + r.width / 2))),
        y: Math.max(4, Math.min(window.innerHeight - 4, Math.round(r.top + r.height / 2)))
      };
    },

    confirmMarkerUnmarked(itemId) {
      const checkbox = document.querySelector(
        '.maplibregl-popup-content input#found-checkbox, .mapboxgl-popup-content input#found-checkbox, .leaflet-popup-content input#found-checkbox'
      );
      const idx = getMapDataIndex();
      const checkboxUnmarked = checkbox ? !checkbox.checked : false;
      if (checkboxUnmarked) {
        syncFallbackUnmarkedState(itemId);
      }
      const storeUnmarked = idx ? !isLocationMarkedFound(idx.md, itemId) : false;
      return {
        unmarked: Boolean(checkboxUnmarked || storeUnmarked),
        checkboxUnmarked: checkboxUnmarked,
        storeUnmarked: storeUnmarked
      };
    },

    syncFallbackUnmarkedState(itemId) {
      syncFallbackUnmarkedState(itemId);
      return true;
    },

    fallbackTogglePopupFound() {
      const popupRoot =
        document.querySelector(
          '.maplibregl-popup-content, .mapboxgl-popup-content, .leaflet-popup-content'
        ) || document;
      const checkbox = popupRoot.querySelector('input#found-checkbox');
      if (!checkbox || !checkbox.checked) return false;
      const clickTarget =
        popupRoot.querySelector('label[for="found-checkbox"]') ||
        popupRoot.querySelector('.marker-button-fancy .custom-control-label') ||
        checkbox.parentElement;
      if (clickTarget && typeof clickTarget.click === 'function') {
        clickTarget.click();
      } else {
        checkbox.click();
      }
      return true;
    },

    closeMapPopup() {
      const closeBtns = document.querySelectorAll(
        '.maplibregl-popup-close-button, .mapboxgl-popup-close-button, .leaflet-popup-close-button'
      );
      for (let i = 0; i < closeBtns.length; i++) {
        if (typeof closeBtns[i].click === 'function') {
          closeBtns[i].click();
        }
      }
      return closeBtns.length > 0;
    },

    async unmarkLocation(item) {
      if (!item) return { ok: false, error: 'Item invalido.' };

      if (item.provider === 'jeanropke') {
        try {
          if (String(item.id).startsWith('ls::') && item.storageKey) {
            localStorage.removeItem(item.storageKey);
            return { ok: true };
          }
          if (item.storageKey && item.itemKey !== undefined) {
            const raw = localStorage.getItem(item.storageKey);
            if (!raw) return { ok: true, skipped: true };
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const next = parsed.filter((x) => String(x) !== String(item.itemKey));
              localStorage.setItem(item.storageKey, JSON.stringify(next));
              return { ok: true };
            }
            if (parsed && typeof parsed === 'object') {
              delete parsed[item.itemKey];
              localStorage.setItem(item.storageKey, JSON.stringify(parsed));
              return { ok: true };
            }
          }
          return { ok: false, error: 'Chave de armazenamento nao reconhecida.' };
        } catch (err) {
          return { ok: false, error: err && err.message ? err.message : String(err) };
        }
      }

      return { ok: false, error: 'Provedor de mapa nao suportado para desmarcacao.' };
    },

    finishBulkUnmark(opts) {
      const provider = this.detectSiteProvider();
      if (provider === 'mapgenie') {
        const closeBtns = document.querySelectorAll(
          '.maplibregl-popup-close-button, .mapboxgl-popup-close-button, .leaflet-popup-close-button'
        );
        for (let i = 0; i < closeBtns.length; i++) {
          if (typeof closeBtns[i].click === 'function') {
            closeBtns[i].click();
          }
        }
        if (opts && opts.restoreHideFound) {
          const labels = document.querySelectorAll('label');
          for (let i = 0; i < labels.length; i++) {
            const lbl = labels[i];
            const text = (lbl.textContent || '').trim().toLowerCase();
            if (text.startsWith('hide found')) {
              const forId = lbl.getAttribute('for');
              const input = forId
                ? document.getElementById(forId)
                : lbl.querySelector('input[type="checkbox"]');
              if (input && !input.checked) {
                lbl.click();
              }
              break;
            }
          }
        }
        if (savedBulkUnmarkView) {
          try {
            const detected = detectMapEngine();
            const map = (detected && detected.map) || mapboxMap || leafletMap;
            const engine = (detected && detected.engine) || savedBulkUnmarkView.engine;
            if (map) {
              if (engine === 'leaflet' && typeof map.setView === 'function') {
                map.setView(
                  [savedBulkUnmarkView.lat, savedBulkUnmarkView.lng],
                  savedBulkUnmarkView.zoom,
                  { animate: false }
                );
              } else if (typeof map.jumpTo === 'function') {
                map.jumpTo({
                  center: [savedBulkUnmarkView.lng, savedBulkUnmarkView.lat],
                  zoom: savedBulkUnmarkView.zoom
                });
              }
            }
          } catch (_) {}
          savedBulkUnmarkView = null;
        }
        return true;
      }

      savedBulkUnmarkView = null;
      if (provider === 'jeanropke' && opts && opts.changedCount > 0) {
        setTimeout(() => {
          location.reload();
        }, 120);
        return true;
      }
      return false;
    }
  };

  if (inheritedState && lastPos) {
    try {
      const det = detectMapEngine();
      if (det) {
        window.__glmApi.updateMarker({
          mapX: lastPos.mapX,
          mapY: lastPos.mapY,
          angle: lastPos.angle,
          iconDataUrl: currentIconDataUrl,
          anchorBottom: currentAnchorBottom,
          radiusVisible: proximityRadiusVisible,
          radiusDistance: proximityRadiusDistance,
          deltaMapX: proximityDeltaMapX,
          deltaMapY: proximityDeltaMapY,
          radiusColor: proximityActiveColor,
          keepIconVisible: keepIconVisibleEnabled
        });
      }
    } catch (_) {}
  }
})();
`;

const TOAST_SHELL_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; height: 100%; display: flex; align-items: flex-end; justify-content: center; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; user-select: none; }
  .toast { margin-bottom: 8px; background: rgba(19, 26, 38, 0.97); color: #eef2f8; border: 2px solid #38bdf8; border-radius: 10px; padding: 9px 14px; font-size: 13px; line-height: 1.35; box-shadow: 0 10px 26px rgba(0,0,0,0.65); display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 24px); opacity: 0; transform: translateY(14px); pointer-events: none; transition: opacity 0.26s ease, transform 0.26s ease, border-color 0.38s ease, box-shadow 0.38s ease; }
  .toast.visible { opacity: 1; transform: translateY(0); pointer-events: auto; }
  .toast-body { display: flex; align-items: center; gap: 9px; min-width: 0; opacity: 1; transition: opacity 0.26s ease; }
  .toast-body.fading { opacity: 0; }
  .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; display: none; box-shadow: 0 0 8px currentColor; }
  .text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 410px; }
  .extra { font-size: 11.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: rgba(255,255,255,0.1); color: #cbd5e1; white-space: nowrap; display: none; flex-shrink: 0; }
  button { background: transparent; border: 0; color: #93a3bd; font-size: 18px; line-height: 1; cursor: pointer; padding: 0 2px; flex-shrink: 0; }
  button:hover { color: #eef2f8; }
</style></head><body>
  <div id="toast" class="toast">
    <div id="body" class="toast-body">
      <span id="dot" class="dot"></span>
      <span id="text" class="text"></span>
      <span id="extra" class="extra"></span>
    </div>
    <button id="closeBtn" type="button" aria-label="Fechar">×</button>
  </div>
  <script>
    (function() {
      var toastEl = document.getElementById('toast');
      var bodyEl = document.getElementById('body');
      var dotEl = document.getElementById('dot');
      var textEl = document.getElementById('text');
      var extraEl = document.getElementById('extra');
      var closeBtn = document.getElementById('closeBtn');
      var currentMode = '';
      var currentKey = '';
      var isVisible = false;
      var fadeTimer = null;

      function applyPayload(s) {
        toastEl.style.borderColor = s.borderColor || '#38bdf8';
        if (s.dotColor) {
          dotEl.style.display = 'inline-block';
          dotEl.style.background = s.dotColor;
          dotEl.style.color = s.dotColor;
        } else {
          dotEl.style.display = 'none';
        }
        textEl.textContent = s.text || '';
        if (s.extra) {
          extraEl.textContent = s.extra;
          extraEl.style.display = 'inline-block';
        } else {
          extraEl.style.display = 'none';
        }
      }

      closeBtn.addEventListener('click', function() {
        if (currentMode === 'proximity') {
          location.hash = 'dismiss-proximity-' + Date.now();
        } else {
          location.hash = 'close-transient-' + Date.now();
        }
      });

      window.__glmRenderBanner = function(s) {
        if (fadeTimer) {
          clearTimeout(fadeTimer);
          fadeTimer = null;
        }
        if (!s || !s.visible) {
          isVisible = false;
          currentKey = '';
          currentMode = '';
          bodyEl.classList.remove('fading');
          toastEl.classList.remove('visible');
          return;
        }
        var nextMode = s.mode || 'transient';
        var nextKey = s.key || s.text || '';

        if (isVisible && currentMode === 'proximity' && nextMode === 'proximity' && currentKey && currentKey !== nextKey) {
          currentKey = nextKey;
          bodyEl.classList.add('fading');
          toastEl.style.borderColor = s.borderColor || '#facc15';
          fadeTimer = setTimeout(function() {
            fadeTimer = null;
            applyPayload(s);
            bodyEl.classList.remove('fading');
          }, 250);
          return;
        }

        currentMode = nextMode;
        currentKey = nextKey;
        bodyEl.classList.remove('fading');
        applyPayload(s);
        if (!isVisible) {
          isVisible = true;
          toastEl.classList.add('visible');
        }
      };
    })();
  </script>
</body></html>`;

export interface ProximityBannerPayload {
  visible: boolean;
  id?: string;
  label?: string;
  distancePx?: number;
  distanceMap?: number;
  extraCount?: number;
  borderColor?: string | null;
}

export class MapViewManager {
  private mapView: WebContentsView | null = null;
  private toastView: WebContentsView | null = null;
  private toastShellReady: Promise<void> | null = null;
  private toastTimer: NodeJS.Timeout | null = null;
  private toastHideTimer: NodeJS.Timeout | null = null;
  private transientToastState: { text: string; borderColor: string } | null = null;
  private proximityBannerState: ProximityBannerPayload | null = null;
  private mapViewVisible = true;
  private drawerWidth = 0;
  private hasLastPosition = false;
  private cspPatched = false;
  private debuggerAttached = false;

  constructor(private readonly mainWindow: BrowserWindow) {
    this.mainWindow.on('resize', () => this.updateBounds());
  }

  private ensureCspAllowsDataImages(): void {
    if (this.cspPatched) {
      return;
    }
    this.cspPatched = true;
    const mapSession = session.fromPartition('persist:gamelivemap-browser');
    mapSession.webRequest.onHeadersReceived((details, callback) => {
      const headers = details.responseHeaders ?? {};
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'content-security-policy' && Array.isArray(headers[key])) {
          headers[key] = headers[key].map((v) =>
            v.includes('img-src') && !v.includes('data:') ? v.replace('img-src', 'img-src data:') : v
          );
        }
      }
      callback({ responseHeaders: headers });
    });
  }

  private ensureView(): WebContentsView {
    if (this.mapView) {
      return this.mapView;
    }

    this.ensureCspAllowsDataImages();

    this.mapView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'map-preload.js'),
        partition: 'persist:gamelivemap-browser',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    this.mapView.setBackgroundColor('#0b0f17');

    this.mapView.webContents.setWindowOpenHandler(({ url }) => {
      void this.loadUrl(url);
      return { action: 'deny' };
    });

    this.mapView.webContents.on('will-navigate', (event, navUrl) => {
      if (navUrl.startsWith('file://') && navUrl.toLowerCase().endsWith('.json')) {
        event.preventDefault();
      }
    });

    this.mapView.webContents.on('did-start-loading', () => {
      this.updateBounds();
    });

    this.mapView.webContents.on('dom-ready', () => {
      if (!this.mapView) return;
      for (const frame of this.mapView.webContents.mainFrame.framesInSubtree) {
        void frame.executeJavaScript(EARLY_HOOK_SCRIPT, true).catch(() => undefined);
      }
      void this.ensurePageBridge();
    });

    this.mapView.webContents.on('did-finish-load', () => {
      this.updateBounds();
      void this.notifyEngineAfterLoad();
    });

    this.mapView.webContents.on('did-navigate', (_e, url) => {
      if (this.mapView) {
        for (const frame of this.mapView.webContents.mainFrame.framesInSubtree) {
          void frame.executeJavaScript(EARLY_HOOK_SCRIPT, true).catch(() => undefined);
        }
      }
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('map:url-changed', url);
      }
    });

    this.mapView.webContents.on('did-navigate-in-page', (_e, url) => {
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('map:url-changed', url);
      }
    });

    this.mapView.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) {
        logWarn('MapView', 'Falha ao carregar pagina do mapa', {
          errorCode,
          errorDescription,
          url: validatedURL
        });
      }
    });

    this.mapView.webContents.on('render-process-gone', (_e, details) => {
      captureMainException(
        new Error(`MapView render-process-gone: ${details.reason}`),
        'MapView',
        { reason: details.reason, exitCode: details.exitCode }
      );
    });

    this.mainWindow.contentView.addChildView(this.mapView);
    this.updateBounds();
    return this.mapView;
  }

  private hasFinalizedMapBounds(bounds?: MapEngineInfo['mapBounds']): boolean {
    if (!bounds) {
      return false;
    }
    if (
      bounds.crsType === 'EPSG:3857' &&
      Math.abs(bounds.west - -180) < 0.01 &&
      Math.abs(bounds.east - 180) < 0.01 &&
      Math.abs(bounds.north - 85.051129) < 0.01
    ) {
      return false;
    }
    return true;
  }

  private async notifyEngineAfterLoad(): Promise<void> {
    const delays = [0, 800, 2200];
    for (const ms of delays) {
      if (ms > 0) {
        await new Promise((r) => setTimeout(r, ms));
      }
      const info = await this.getEngineInfo();
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('map:engine-info', info);
      }
      if (info.detected && this.hasFinalizedMapBounds(info.mapBounds)) {
        break;
      }
    }
  }

  private async ensurePageBridgeOnFrame(frame: Electron.WebFrameMain): Promise<void> {
    try {
      await frame.executeJavaScript(PAGE_BRIDGE_SCRIPT, true);
    } catch {
      // Frame ainda inicializando ou inacessível
    }
  }

  private async ensurePageBridge(): Promise<void> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return;
    }
    const frames = this.mapView.webContents.mainFrame.framesInSubtree;
    for (const frame of frames) {
      await this.ensurePageBridgeOnFrame(frame);
    }
  }

  private async runOnPage<T>(expr: string): Promise<T | null> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return null;
    }
    const mainFrame = this.mapView.webContents.mainFrame;
    if (!mainFrame || mainFrame.detached) {
      return null;
    }
    const frames = Array.isArray(mainFrame.framesInSubtree) ? mainFrame.framesInSubtree : [mainFrame];
    let lastFallback: T | null = null;
    for (const frame of frames) {
      if (!frame || frame.detached) continue;
      try {
        await this.ensurePageBridgeOnFrame(frame);
        const res = (await frame.executeJavaScript(expr, true)) as T;
        if (res && typeof res === 'object' && 'detected' in (res as Record<string, unknown>)) {
          if ((res as unknown as MapEngineInfo).detected) {
            return res;
          }
          lastFallback = res;
        } else if (res) {
          return res;
        }
      } catch {
        // Tenta próximo frame
      }
    }
    return lastFallback;
  }

  private async ensureEarlyDebuggerHook(view: WebContentsView): Promise<void> {
    if (this.debuggerAttached && view.webContents.debugger.isAttached()) {
      return;
    }
    try {
      if (!view.webContents.debugger.isAttached()) {
        view.webContents.debugger.attach('1.3');
      }
      this.debuggerAttached = true;
      view.webContents.debugger.removeAllListeners('detach');
      view.webContents.debugger.removeAllListeners('message');

      view.webContents.debugger.on('detach', () => {
        this.debuggerAttached = false;
      });

      view.webContents.debugger.on('message', async (_evt, method, params) => {
        if (method !== 'Fetch.requestPaused' || !view.webContents.debugger.isAttached()) {
          return;
        }
        const { requestId, request, responseStatusCode, responseHeaders } = params as {
          requestId: string;
          request?: { url?: string };
          responseStatusCode?: number;
          responseHeaders?: Array<{ name: string; value: string }>;
        };
        try {
          if (responseStatusCode === 200) {
            const bodyRes = (await view.webContents.debugger.sendCommand('Fetch.getResponseBody', {
              requestId
            })) as { body: string; base64Encoded: boolean };
            let code = bodyRes.base64Encoded
              ? Buffer.from(bodyRes.body, 'base64').toString('utf8')
              : bodyRes.body;
            let hits = 0;
            code = code.replace(
              /\b(addControl|getCanvasContainer|getCenter|flyTo|jumpTo|resize)\s*\(([^)]*)\)\s*\{/g,
              (_match, fn: string, args: string) => {
                hits++;
                return `${fn}(${args}){if(this&&typeof this.getCanvasContainer==="function"&&typeof this.project==="function")window.__glmMapboxMap=this;`;
              }
            );
            logDebug('MapView', 'Fetch interceptado para MapLibre', {
              url: request?.url ?? 'unknown',
              status: responseStatusCode,
              hits,
              len: code.length
            });
            await view.webContents.debugger.sendCommand('Fetch.fulfillRequest', {
              requestId,
              responseCode: responseStatusCode,
              responseHeaders,
              body: Buffer.from(code, 'utf8').toString('base64')
            });
            return;
          }
          logDebug('MapView', 'Fetch ignorado (status != 200)', {
            url: request?.url ?? 'unknown',
            status: responseStatusCode
          });
        } catch (err) {
          logWarn('MapView', 'Erro ao interceptar Fetch CDP', {
            error: err instanceof Error ? err.message : String(err)
          });
        }
        await view.webContents.debugger
          .sendCommand('Fetch.continueRequest', { requestId })
          .catch(() => undefined);
      });

      const setup = Promise.all([
        view.webContents.debugger.sendCommand('Page.enable'),
        view.webContents.debugger.sendCommand('Network.enable'),
        view.webContents.debugger.sendCommand('Network.setCacheDisabled', { cacheDisabled: true }),
        view.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
          source: EARLY_HOOK_SCRIPT
        }),
        view.webContents.debugger.sendCommand('Fetch.enable', {
          patterns: [{ urlPattern: '*maplibre*', requestStage: 'Response' }]
        })
      ]);

      await Promise.race([setup, new Promise((r) => setTimeout(r, 2500))]);
    } catch (err) {
      this.debuggerAttached = false;
      captureMainException(err, 'MapView:debuggerHook');
    }
  }

  async loadUrl(url: string): Promise<boolean> {
    const trimmed = url.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return false;
    }
    const view = this.ensureView();
    await this.ensureEarlyDebuggerHook(view);
    this.mapViewVisible = true;
    view.setVisible(true);
    this.updateBounds();
    logInfo('MapView', 'Carregando URL do mapa', { url: trimmed });
    // Inicia o carregamento imediatamente sem bloquear o 1º clique esperando todos os iframes/anúncios
    void view.webContents.loadURL(trimmed).catch((err) => {
      const e = err as { code?: string; errno?: number };
      if (e?.code !== 'ERR_ABORTED' && e?.errno !== -3) {
        captureMainException(err, 'MapView:loadURL', { url: trimmed });
      }
    });
    return true;
  }

  setVisible(visible: boolean): void {
    this.mapViewVisible = visible;
    if (this.mapView && !this.mainWindow.isDestroyed()) {
      this.mapView.setVisible(visible);
    }
    if (!visible) {
      if (this.toastView && !this.mainWindow.isDestroyed()) {
        this.toastView.setVisible(false);
      }
    } else if (this.transientToastState || this.proximityBannerState?.visible) {
      void this.syncBannerOverlay();
    }
  }

  async getEngineInfo(): Promise<MapEngineInfo> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return { detected: false, engine: 'none', diagnostic: 'mapView não carregada' };
    }
    const mainFrame = this.mapView.webContents.mainFrame;
    if (!mainFrame || mainFrame.detached) {
      return { detected: false, engine: 'none', diagnostic: 'mainFrame indisponivel' };
    }
    const frames = Array.isArray(mainFrame.framesInSubtree) ? mainFrame.framesInSubtree : [mainFrame];
    let mainFallback: MapEngineInfo | null = null;
    let lastError = '';

    for (const frame of frames) {
      if (!frame || frame.detached) continue;
      let frameUrl = '';
      try {
        frameUrl = frame.url || '';
      } catch {
        continue;
      }
      if (frame !== mainFrame && (frameUrl.includes('recaptcha') || frameUrl === 'about:blank')) {
        continue;
      }
      try {
        await this.ensurePageBridgeOnFrame(frame);
        const info = (await frame.executeJavaScript('window.__glmApi.getEngineInfo()', true)) as MapEngineInfo;
        if (info?.detected) {
          return info;
        }
        if (frame === mainFrame && info) {
          mainFallback = info;
        } else if (!mainFallback && info) {
          mainFallback = info;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (frame === mainFrame) {
          lastError = `mainFrame err: ${msg}`;
        } else if (!lastError) {
          lastError = msg;
        }
      }
    }

    const fallback: MapEngineInfo = mainFallback ?? {
      detected: false,
      engine: 'none',
      diagnostic: `mainUrl=${mainFrame.url}, frames=${frames.length}${lastError ? `, ${lastError}` : ''}`
    };
    logWarn('MapView', 'Engine nao detectada', { diagnostic: fallback.diagnostic });
    return fallback;
  }

  private sanitizeBorderColor(borderColor?: string | null, fallback = '#38bdf8'): string {
    return borderColor && /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla)\([0-9.,\s%]+\))$/.test(borderColor.trim())
      ? borderColor.trim()
      : fallback;
  }

  private async ensureToastShell(): Promise<WebContentsView | null> {
    if (this.mainWindow.isDestroyed()) {
      return null;
    }
    if (!this.toastView) {
      this.toastView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false
        }
      });
      this.toastView.setBackgroundColor('#00000000');
      this.toastView.webContents.on('did-navigate-in-page', (_e, url) => {
        if (url.includes('#dismiss-proximity')) {
          this.proximityBannerState = null;
          if (!this.mainWindow.isDestroyed()) {
            this.mainWindow.webContents.send('map:proximity-banner-dismissed');
          }
          void this.syncBannerOverlay();
        } else if (url.includes('#close-transient') || url.endsWith('#close')) {
          this.clearTransientToast();
        }
      });
      this.mainWindow.contentView.addChildView(this.toastView);
      this.updateToastBounds();
      this.toastView.setVisible(false);

      this.toastShellReady = this.toastView.webContents
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(TOAST_SHELL_HTML)}`)
        .catch((err) => {
          const e = err as { code?: string; errno?: number };
          if (e?.code !== 'ERR_ABORTED' && e?.errno !== -3) {
            logWarn('MapView', 'Erro ao carregar shell do toast', {
              error: err instanceof Error ? err.message : String(err)
            });
          }
        });
    }
    if (this.toastShellReady) {
      await this.toastShellReady;
    }
    return this.toastView;
  }

  private bringToastToFront(): void {
    if (!this.toastView || this.mainWindow.isDestroyed()) {
      return;
    }
    try {
      this.mainWindow.contentView.removeChildView(this.toastView);
    } catch {
      // Ainda não adicionado
    }
    this.mainWindow.contentView.addChildView(this.toastView);
    this.updateToastBounds();
  }

  private clearTransientToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.transientToastState = null;
    void this.syncBannerOverlay();
  }

  private async syncBannerOverlay(): Promise<boolean> {
    if (this.mainWindow.isDestroyed()) {
      return false;
    }
    const view = await this.ensureToastShell();
    if (!view || this.mainWindow.isDestroyed()) {
      return false;
    }

    if (this.toastHideTimer) {
      clearTimeout(this.toastHideTimer);
      this.toastHideTimer = null;
    }

    if (!this.mapViewVisible && !this.transientToastState) {
      view.setVisible(false);
      return false;
    }

    if (this.transientToastState) {
      this.bringToastToFront();
      view.setVisible(true);
      const payload = {
        visible: true,
        mode: 'transient',
        key: `transient:${this.transientToastState.text}`,
        text: this.transientToastState.text,
        extra: '',
        dotColor: '',
        borderColor: this.transientToastState.borderColor
      };
      await view.webContents
        .executeJavaScript(`window.__glmRenderBanner && window.__glmRenderBanner(${JSON.stringify(payload)})`, true)
        .catch(() => undefined);
      return true;
    }

    if (this.proximityBannerState?.visible && this.proximityBannerState.label) {
      this.bringToastToFront();
      view.setVisible(true);
      const color = this.sanitizeBorderColor(this.proximityBannerState.borderColor, '#facc15');
      const distSuffix =
        typeof this.proximityBannerState.distanceMap === 'number'
          ? ` (${Math.round(this.proximityBannerState.distanceMap)} un.)`
          : typeof this.proximityBannerState.distancePx === 'number'
            ? ` (${Math.round(this.proximityBannerState.distancePx)}px)`
            : '';
      const extraCount = this.proximityBannerState.extraCount ?? 0;
      const payload = {
        visible: true,
        mode: 'proximity',
        key: this.proximityBannerState.id || this.proximityBannerState.label,
        text: `Item próximo: ${this.proximityBannerState.label}${distSuffix}`,
        extra: extraCount > 0 ? `+${extraCount} no raio` : '',
        dotColor: color,
        borderColor: color
      };
      await view.webContents
        .executeJavaScript(`window.__glmRenderBanner && window.__glmRenderBanner(${JSON.stringify(payload)})`, true)
        .catch(() => undefined);
      return true;
    }

    // Fade-out suave e oculta a view após 270ms para não interceptar cliques na base do mapa
    await view.webContents
      .executeJavaScript('window.__glmRenderBanner && window.__glmRenderBanner({ visible: false })', true)
      .catch(() => undefined);
    this.toastHideTimer = setTimeout(() => {
      this.toastHideTimer = null;
      if (!this.transientToastState && !this.proximityBannerState?.visible && this.toastView && !this.mainWindow.isDestroyed()) {
        this.toastView.setVisible(false);
      }
    }, 270);
    return true;
  }

  async showToast(message: string, borderColor?: string): Promise<boolean> {
    if (this.mainWindow.isDestroyed()) {
      return false;
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.transientToastState = {
      text: message,
      borderColor: this.sanitizeBorderColor(borderColor, '#38bdf8')
    };
    const ok = await this.syncBannerOverlay();
    this.toastTimer = setTimeout(() => {
      this.clearTransientToast();
    }, 3600);
    return ok;
  }

  async setProximityBanner(payload: ProximityBannerPayload): Promise<boolean> {
    if (this.mainWindow.isDestroyed()) {
      return false;
    }
    this.proximityBannerState = payload?.visible ? { ...payload } : null;
    if (this.transientToastState) {
      // Será exibido automaticamente assim que o toast pontual expirar
      return true;
    }
    return this.syncBannerOverlay();
  }

  private hideToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.toastHideTimer) {
      clearTimeout(this.toastHideTimer);
      this.toastHideTimer = null;
    }
    this.transientToastState = null;
    this.proximityBannerState = null;
    if (this.toastView && !this.mainWindow.isDestroyed()) {
      this.toastView.setVisible(false);
    }
  }

  private updateToastBounds(): void {
    if (!this.toastView || this.mainWindow.isDestroyed()) {
      return;
    }
    const [width, height] = this.mainWindow.getContentSize();
    const availableW = Math.max(280, width - this.drawerWidth);
    const toastW = Math.min(580, Math.max(260, availableW - 32));
    const toastH = 66;
    this.toastView.setBounds({
      x: Math.max(0, Math.round((availableW - toastW) / 2)),
      y: Math.max(0, height - toastH - 10),
      width: toastW,
      height: toastH
    });
  }

  setDrawerWidth(widthPx: number): void {
    this.drawerWidth = Math.max(0, widthPx);
    this.updateBounds();
  }

  updateBounds(): void {
    this.updateToastBounds();
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return;
    }
    const [width, height] = this.mainWindow.getContentSize();
    this.mapView.setBounds({
      x: 0,
      y: TOP_BAR_HEIGHT,
      width: Math.max(0, width - this.drawerWidth),
      height: Math.max(0, height - TOP_BAR_HEIGHT)
    });
  }

  async updateMarker(payload: {
    mapX: number;
    mapY: number;
    angle?: number;
    iconDataUrl?: string;
    anchorBottom?: boolean;
    radiusVisible?: boolean;
    radiusDistance?: number;
    deltaMapX?: number;
    deltaMapY?: number;
    radiusColor?: string;
    keepIconVisible?: boolean;
  }): Promise<boolean> {
    if (!this.mapView) {
      return false;
    }
    const ok = await this.runOnPage<boolean>(`window.__glmApi.updateMarker(${JSON.stringify(payload)})`);
    if (ok) {
      this.hasLastPosition = true;
    }
    return ok === true;
  }

  async setKeepIconVisible(enabled: boolean): Promise<boolean> {
    if (!this.mapView) {
      return false;
    }
    const ok = await this.runOnPage<boolean>(
      `window.__glmApi.setKeepIconVisible(${JSON.stringify({ enabled })})`
    );
    return ok === true;
  }

  async setProximityRadius(payload: {
    visible: boolean;
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
    activeColor?: string | null;
  }): Promise<boolean> {
    if (!this.mapView) {
      return false;
    }
    const ok = await this.runOnPage<boolean>(
      `window.__glmApi.setProximityRadius(${JSON.stringify({
        visible: payload.visible,
        radiusDistance: payload.radiusDistance,
        deltaMapX: payload.deltaMapX,
        deltaMapY: payload.deltaMapY,
        activeColor: payload.activeColor ?? ''
      })})`
    );
    return ok === true;
  }

  setIcon(payload: { iconDataUrl: string; anchorBottom?: boolean }): void {
    if (!this.mapView) {
      return;
    }
    void this.runOnPage(`window.__glmApi.setIcon(${JSON.stringify(payload)})`);
  }

  async plotTestMarker(payload: {
    iconDataUrl: string;
    anchorBottom?: boolean;
    radiusVisible?: boolean;
    radiusDistance?: number;
    deltaMapX?: number;
    deltaMapY?: number;
    keepIconVisible?: boolean;
  }): Promise<boolean> {
    if (!this.mapView) {
      return false;
    }
    const ok = await this.runOnPage<boolean>(`window.__glmApi.plotAtCenter(${JSON.stringify(payload)})`);
    if (ok) {
      this.hasLastPosition = true;
    }
    return ok === true;
  }

  async centerOnPlayer(): Promise<boolean> {
    if (!this.mapView || !this.hasLastPosition) {
      return false;
    }
    const res = await this.runOnPage<boolean>('window.__glmApi.centerPlayer()');
    return res === true;
  }

  async findNearbyMarkers(payload: {
    mapX: number;
    mapY: number;
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
    onlyActive: boolean;
  }): Promise<Array<{ id: string; label: string; distancePx: number; distanceMap?: number; color: string | null }>> {
    if (!this.mapView) {
      return [];
    }
    const res = await this.runOnPage<
      Array<{ id: string; label: string; distancePx: number; distanceMap?: number; color: string | null }>
    >(
      `window.__glmApi.findNearbyMarkers(${JSON.stringify(payload)})`
    );
    return Array.isArray(res) ? res : [];
  }

  private async runOnMapSiteFrame<T>(expr: string): Promise<T | null> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return null;
    }
    const mainFrame = this.mapView.webContents.mainFrame;
    if (!mainFrame || mainFrame.detached) {
      return null;
    }
    const allFrames = Array.isArray(mainFrame.framesInSubtree) ? mainFrame.framesInSubtree : [mainFrame];
    const candidates: Electron.WebFrameMain[] = [mainFrame];
    for (const frame of allFrames) {
      if (!frame || frame === mainFrame || frame.detached) continue;
      try {
        const u = (frame.url || '').toLowerCase();
        if (u.includes('mapgenie.io') || u.includes('jeanropke.github.io')) {
          candidates.push(frame);
        }
      } catch {
        // Ignora subframe destruído/inacessível
      }
    }

    let lastResult: T | null = null;
    for (const frame of candidates) {
      if (!frame || frame.detached) continue;
      let frameUrl = '';
      try {
        frameUrl = frame.url || '';
        await this.ensurePageBridgeOnFrame(frame);
        const res = (await frame.executeJavaScript(expr, true)) as T;
        if (res && typeof res === 'object' && 'provider' in (res as Record<string, unknown>)) {
          const prov = (res as unknown as { provider?: string }).provider;
          if (prov && prov !== 'unknown') {
            return res;
          }
          lastResult = res;
        } else if (res !== undefined && res !== null) {
          return res;
        }
      } catch (err) {
        logWarn('MapView:BulkUnmark', 'Erro ao executar script de desmarcacao no frame do mapa', {
          frameUrl,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    return lastResult;
  }

  async prepareBulkUnmark(): Promise<{ provider: string; toggledHideFound: boolean }> {
    if (!this.mapView) {
      return { provider: 'unknown', toggledHideFound: false };
    }
    const res = await this.runOnMapSiteFrame<{ provider: string; toggledHideFound: boolean }>(
      'window.__glmApi.prepareBulkUnmark()'
    );
    return res ?? { provider: 'unknown', toggledHideFound: false };
  }

  async getMarkedLocationsSummary(onlyVisibleCategories: boolean): Promise<{
    provider: string;
    total: number;
    items: Array<{
      provider: string;
      id: string;
      title: string;
      lat?: number;
      lng?: number;
      storageKey?: string;
      itemKey?: string;
    }>;
  }> {
    if (!this.mapView) {
      return { provider: 'unknown', total: 0, items: [] };
    }
    const res = await this.runOnMapSiteFrame<{
      provider: string;
      total: number;
      diagnostic?: string;
      items: Array<{
        provider: string;
        id: string;
        title: string;
        lat?: number;
        lng?: number;
        storageKey?: string;
        itemKey?: string;
      }>;
    }>(`window.__glmApi.getMarkedLocationsSummary(${JSON.stringify({ onlyVisibleCategories })})`);
    if (res && res.provider !== 'unknown') {
      if (res.total === 0 && res.diagnostic) {
        logInfo('MapView:BulkUnmark', 'Resumo de marcacoes vazio', {
          provider: res.provider,
          onlyVisibleCategories,
          diagnostic: res.diagnostic
        });
      }
      return res;
    }
    const url = (this.mapView.webContents.getURL() || '').toLowerCase();
    const fallbackProvider = url.includes('mapgenie.io')
      ? 'mapgenie'
      : url.includes('jeanropke.github.io')
        ? 'jeanropke'
        : 'unknown';
    logWarn('MapView:BulkUnmark', 'Provider de desmarcacao nao resolvido pelo bridge', {
      url,
      bridgeProvider: res?.provider ?? null
    });
    return res ?? { provider: fallbackProvider, total: 0, items: [] };
  }

  private async sendTrustedClick(x: number, y: number): Promise<void> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return;
    }
    const rx = Math.round(x);
    const ry = Math.round(y);
    const wc = this.mapView.webContents;
    wc.sendInputEvent({ type: 'mouseMove', x: rx, y: ry });
    await new Promise((r) => setTimeout(r, 25));
    wc.sendInputEvent({ type: 'mouseDown', x: rx, y: ry, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 35));
    wc.sendInputEvent({ type: 'mouseUp', x: rx, y: ry, button: 'left', clickCount: 1 });
  }

  async unmarkLocation(item: {
    provider: string;
    id: string;
    title?: string;
    lat?: number;
    lng?: number;
    storageKey?: string;
    itemKey?: string;
  }): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
    if (!this.mapView) {
      return { ok: false, error: 'Mapa nao carregado.' };
    }

    if (item.provider !== 'mapgenie') {
      const res = await this.runOnMapSiteFrame<{ ok: boolean; skipped?: boolean; error?: string }>(
        `window.__glmApi.unmarkLocation(${JSON.stringify(item)})`
      );
      return res ?? { ok: false, error: 'Falha ao executar desmarcacao na pagina.' };
    }

    const prep = await this.runOnMapSiteFrame<{
      status: 'ready' | 'skipped' | 'error';
      points?: Array<{ x: number; y: number }>;
      error?: string;
    }>(`window.__glmApi.prepareMarkerForClick(${JSON.stringify(item)})`);

    if (!prep) {
      return { ok: false, error: 'Falha ao posicionar marcador no mapa.' };
    }
    if (prep.status === 'skipped') {
      return { ok: true, skipped: true };
    }
    if (prep.status === 'error' || !prep.points || prep.points.length === 0) {
      return { ok: false, error: prep.error || 'Pino do marcador nao localizado.' };
    }

    let popupTarget: { open: boolean; checked: boolean; x: number; y: number; noRect?: boolean } | null = null;
    for (const pt of prep.points) {
      await this.sendTrustedClick(pt.x, pt.y);
      for (let attempt = 0; attempt < 8; attempt++) {
        await new Promise((r) => setTimeout(r, 55));
        const res = await this.runOnMapSiteFrame<{
          open: boolean;
          checked: boolean;
          x: number;
          y: number;
          noRect?: boolean;
        }>('window.__glmApi.getPopupFoundToggleTarget()');
        if (res && res.open) {
          popupTarget = res;
          break;
        }
      }
      if (popupTarget?.open) {
        break;
      }
    }

    if (!popupTarget || !popupTarget.open) {
      logWarn('MapView:BulkUnmark', 'Popup do marcador nao abriu apos cliques confiaveis', {
        id: item.id,
        title: item.title,
        points: prep.points
      });
      return { ok: false, error: 'Popup do marcador nao abriu.' };
    }

    if (!popupTarget.checked) {
      await this.runOnMapSiteFrame<boolean>(
        `window.__glmApi.syncFallbackUnmarkedState(${JSON.stringify(item.id)})`
      );
      await this.runOnMapSiteFrame<boolean>('window.__glmApi.closeMapPopup()');
      return { ok: true, skipped: true };
    }

    if (!popupTarget.noRect && popupTarget.x > 0 && popupTarget.y > 0) {
      await this.sendTrustedClick(popupTarget.x, popupTarget.y);
    } else {
      await this.runOnMapSiteFrame<boolean>('window.__glmApi.fallbackTogglePopupFound()');
    }

    let confirmedUnmarked = false;
    for (let wait = 0; wait < 16; wait++) {
      await new Promise((r) => setTimeout(r, 70));
      const check = await this.runOnMapSiteFrame<{
        unmarked: boolean;
        checkboxUnmarked: boolean;
        storeUnmarked: boolean;
      }>(`window.__glmApi.confirmMarkerUnmarked(${JSON.stringify(item.id)})`);
      if (check?.unmarked) {
        confirmedUnmarked = true;
        break;
      }
      if (wait === 5) {
        await this.runOnMapSiteFrame<boolean>('window.__glmApi.fallbackTogglePopupFound()');
      }
    }

    await this.runOnMapSiteFrame<boolean>('window.__glmApi.closeMapPopup()');

    if (!confirmedUnmarked) {
      logWarn('MapView:BulkUnmark', 'Checkbox Found permaneceu ativo apos clique no popup', {
        id: item.id,
        title: item.title
      });
      return { ok: false, error: 'Checkbox Found nao desmarcou apos o clique.' };
    }

    return { ok: true };
  }

  async finishBulkUnmark(opts: { restoreHideFound?: boolean; changedCount?: number }): Promise<boolean> {
    if (!this.mapView) {
      return false;
    }
    const res = await this.runOnMapSiteFrame<boolean>(
      `window.__glmApi.finishBulkUnmark(${JSON.stringify(opts)})`
    );
    return res === true;
  }

  async openMapDevTools(): Promise<boolean> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return false;
    }
    this.mapView.webContents.openDevTools({ mode: 'detach' });
    try {
      const summary = await this.mapView.webContents.executeJavaScript(
        `(() => {
          const scripts = Array.from(document.scripts).map(s => s.src || '[inline]').slice(0, 15);
          const mbEl = document.querySelector('.mapboxgl-map, .maplibregl-map, #map');
          const mbHtml = mbEl ? mbEl.outerHTML.slice(0, 400) : 'none';
          const mbKeys = mbEl ? Object.getOwnPropertyNames(mbEl) : [];
          return { url: location.href, scripts, mbKeys, mbHtml };
        })()`,
        true
      );
      logDebug('MapView', 'DOM Summary para DevTools', { summary });
    } catch {
      // Ignora se ainda carregando
    }
    return true;
  }

  openExternally(url: string): Promise<void> {
    return shell.openExternal(url);
  }

  destroy(): void {
    this.hideToast();
    if (this.toastView && !this.mainWindow.isDestroyed()) {
      try {
        this.mainWindow.contentView.removeChildView(this.toastView);
      } catch {
        // Ignora se já removido
      }
    }
    this.toastView = null;
    if (this.mapView && !this.mainWindow.isDestroyed()) {
      if (this.debuggerAttached) {
        try {
          this.mapView.webContents.debugger.detach();
        } catch {
          // Ignora se já desconectado
        }
        this.debuggerAttached = false;
      }
      this.mainWindow.contentView.removeChildView(this.mapView);
    }
    this.mapView = null;
  }
}

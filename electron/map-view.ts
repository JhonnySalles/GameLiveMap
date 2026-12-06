import { BrowserWindow, WebContentsView, session, shell } from 'electron';
import * as path from 'path';

const TOP_BAR_HEIGHT = 48;

export interface MapEngineInfo {
  detected: boolean;
  engine: 'leaflet' | 'mapbox' | 'none';
  center?: { mapX: number; mapY: number };
  diagnostic?: string;
}

const EARLY_HOOK_SCRIPT = `
(function() {
  if (window.__glmEarlyHook) return;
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
        } else if (
          typeof thisArg.getCenter === 'function' &&
          typeof thisArg.project === 'function' &&
          typeof thisArg.unproject === 'function' &&
          typeof thisArg.getCanvasContainer === 'function' &&
          typeof thisArg.on === 'function'
        ) {
          window.__glmMapboxMap = thisArg;
          restoreBind();
        }
      } catch (_) {}
    }
    return origBind.apply(this, arguments);
  }
  Function.prototype.bind = hookedBind;

  // Captura MapLibre/Mapbox em bundles ES/Rolldown que usam arrow functions (sem .bind)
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
          window.__glmMapboxMap = this;
          try { delete Object.prototype._canvasContainer; } catch (_) {}
          restoreAll();
        }
      }
    });
  } catch (_) {}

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
    try { delete Object.prototype._canvasContainer; } catch (_) {}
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
    try { delete Object.prototype._canvasContainer; } catch (_) {}
  }, 10000);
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
        window.__glmMapboxMap = inst;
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
  if (window.__glmApi) return;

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

  let lastPos = null;
  let currentIconDataUrl = '';
  let currentAnchorBottom = false;
  let isMarkerDragging = false;
  let lastLeafletIconKey = '';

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
    return !!(
      o &&
      typeof o === 'object' &&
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

    // Bindings lexicais globais (const/class no topo, ex: MapBase.map no JeanRopke GTA3Map)
    try {
      if (typeof MapBase !== 'undefined' && MapBase && MapBase.map && isLeafletMap(MapBase.map)) {
        leafletMap = MapBase.map;
        return { engine: 'leaflet', map: leafletMap };
      }
    } catch (_) {}
    try {
      if (typeof map !== 'undefined' && map) {
        if (isLeafletMap(map)) { leafletMap = map; return { engine: 'leaflet', map: leafletMap }; }
        if (isMapboxMap(map)) { mapboxMap = map; return { engine: 'mapbox', map: mapboxMap }; }
      }
    } catch (_) {}

    const priorityRoots = [window.map, window.MapBase, window.MG, window.app, window.mapInstance, window._map];
    for (const root of priorityRoots) {
      if (root && typeof root === 'object') {
        const found = deepFindMap(root, 2);
        if (found) {
          if (found.engine === 'leaflet') leafletMap = found.map;
          if (found.engine === 'mapbox') mapboxMap = found.map;
          return found;
        }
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
      ', L=' + (!!window.L) + ', MapBase=' + hasMapBase + ', mb=' + (!!(window.mapboxgl || window.maplibregl)) +
      ', leafletDOM=' + lCount + ', mapboxDOM=' + mCount + (mKeys ? '[' + mKeys + ']' : '') + ', canvas=' + cCount + ', iframes=' + iframes;
  }

  function buildLeafletIcon(L, angle) {
    const anchorY = currentAnchorBottom ? 36 : 18;
    if (currentIconDataUrl) {
      if (typeof angle === 'number' && !currentAnchorBottom) {
        const deg = (angle * 180) / Math.PI;
        return L.divIcon({
          className: 'glm-player-pin',
          html: '<img src="' + currentIconDataUrl + '" style="width:36px;height:36px;display:block;transform:rotate(' + deg + 'deg);filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));" />',
          iconSize: [36, 36],
          iconAnchor: [18, anchorY]
        });
      }
      return L.icon({
        iconUrl: currentIconDataUrl,
        iconSize: [36, 36],
        iconAnchor: [18, anchorY],
        className: 'glm-player-pin'
      });
    }
    return L.divIcon({
      className: 'glm-player-pin',
      html: '<div style="width:22px;height:22px;border-radius:50%;background:#38bdf8;border:3px solid #fff;box-shadow:0 0 10px rgba(0,0,0,0.75);"></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });
  }

  function ensureLeafletMarker(map, pos) {
    const latLng = [pos.mapY, pos.mapX];

    // 1. Se window.L estiver acessível, usa L.marker nativo
    if (window.L && typeof window.L.marker === 'function') {
      if (leafletCustomEl) { leafletCustomEl.remove(); leafletCustomEl = null; }
      if (!leafletMarker) {
        lastLeafletIconKey = currentIconDataUrl + '|' + (currentAnchorBottom ? '1' : '0');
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
        const iconKey = currentIconDataUrl + '|' + (currentAnchorBottom ? '1' : '0');
        if (iconKey !== lastLeafletIconKey) {
          lastLeafletIconKey = iconKey;
          leafletMarker.setIcon(buildLeafletIcon(window.L, pos.angle));
        } else if (typeof pos.angle === 'number' && !currentAnchorBottom) {
          const el = leafletMarker.getElement && leafletMarker.getElement();
          const img = el && el.querySelector ? el.querySelector('img') : null;
          if (img) {
            img.style.transform = 'rotate(' + ((pos.angle * 180) / Math.PI) + 'deg)';
          }
        }
      }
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
        'position:absolute;cursor:grab;user-select:none;touch-action:none;margin-left:-18px;margin-top:' +
        (currentAnchorBottom ? '-36px;' : '-18px;');
      leafletCustomImg = document.createElement('img');
      leafletCustomImg.style.cssText =
        'width:36px;height:36px;display:block;pointer-events:none;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));';
      leafletCustomEl.appendChild(leafletCustomImg);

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

    if (currentIconDataUrl && leafletCustomImg) {
      leafletCustomImg.src = currentIconDataUrl;
    }
    syncLeafletPanePos();
    return true;
  }

  function ensureMapboxMarker(map, pos) {
    const mb = window.mapboxgl || window.maplibregl;
    if (mb && mb.Marker) {
      if (mapboxCustomEl) { mapboxCustomEl.remove(); mapboxCustomEl = null; }
      if (!mapboxMarker) {
        const container = document.createElement('div');
        container.style.cursor = 'grab';
        mapboxImgEl = document.createElement('img');
        mapboxImgEl.style.width = '36px';
        mapboxImgEl.style.height = '36px';
        mapboxImgEl.style.display = 'block';
        mapboxImgEl.style.filter = 'drop-shadow(0 2px 6px rgba(0,0,0,0.75))';
        if (currentIconDataUrl) mapboxImgEl.src = currentIconDataUrl;
        container.appendChild(mapboxImgEl);

        mapboxMarker = new mb.Marker({
          element: container,
          draggable: true,
          anchor: currentAnchorBottom ? 'bottom' : 'center'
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
        if (mapboxImgEl && currentIconDataUrl) mapboxImgEl.src = currentIconDataUrl;
      }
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
      mapboxCustomEl.className = 'mapboxgl-marker';
      mapboxCustomEl.style.cssText = 'position:absolute;cursor:grab;user-select:none;touch-action:none;transform:translate(-50%,' + (currentAnchorBottom ? '-100%' : '-50%') + ');z-index:2;';
      mapboxCustomImg = document.createElement('img');
      mapboxCustomImg.style.cssText = 'width:36px;height:36px;display:block;pointer-events:none;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.75));';
      mapboxCustomEl.appendChild(mapboxCustomImg);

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
        mapboxCustomEl.style.left = (e.clientX - rect.left) + 'px';
        mapboxCustomEl.style.top = (e.clientY - rect.top) + 'px';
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
    }

    if (currentIconDataUrl && mapboxCustomImg) {
      mapboxCustomImg.src = currentIconDataUrl;
    }
    syncCustomPos();
    return true;
  }

  window.__glmApi = {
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
        try {
          const c = detected.map.getCenter();
          return {
            detected: true,
            engine: detected.engine,
            center: { mapX: Number(c.lng), mapY: Number(c.lat) }
          };
        } catch (_) {
          return { detected: true, engine: detected.engine };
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
      if (isMarkerDragging) {
        lastPos = p;
        return true;
      }
      const detected = detectMapEngine();
      if (!detected) return false;
      lastPos = p;
      if (detected.engine === 'leaflet') {
        return ensureLeafletMarker(detected.map, p);
      }
      return ensureMapboxMarker(detected.map, p);
    },

    setIcon(p) {
      currentIconDataUrl = p.iconDataUrl || '';
      currentAnchorBottom = !!p.anchorBottom;
      if (leafletMarker && window.L) {
        lastLeafletIconKey = currentIconDataUrl + '|' + (currentAnchorBottom ? '1' : '0');
        leafletMarker.setIcon(buildLeafletIcon(window.L, lastPos && lastPos.angle));
      }
      if (leafletCustomImg && currentIconDataUrl) {
        leafletCustomImg.src = currentIconDataUrl;
      }
      if (mapboxImgEl && currentIconDataUrl) {
        mapboxImgEl.src = currentIconDataUrl;
      }
      if (mapboxCustomImg && currentIconDataUrl) {
        mapboxCustomImg.src = currentIconDataUrl;
      }
      return true;
    },

    plotAtCenter(p) {
      if (p.iconDataUrl) currentIconDataUrl = p.iconDataUrl;
      currentAnchorBottom = !!p.anchorBottom;
      const detected = detectMapEngine();
      if (!detected) return false;
      const c = detected.map.getCenter();
      return this.updateMarker({ mapX: Number(c.lng), mapY: Number(c.lat) });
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
      const radiusPx = Math.max(5, Number(opts && opts.radiusPx) || 50);
      const onlyActive = !(opts && opts.onlyActive === false);
      const mapX = Number(opts && opts.mapX);
      const mapY = Number(opts && opts.mapY);
      if (!Number.isFinite(mapX) || !Number.isFinite(mapY)) return [];

      let container = null;
      let playerPt = null;
      try {
        if (detected.engine === 'leaflet') {
          container = map.getContainer ? map.getContainer() : document.querySelector('.leaflet-container');
          playerPt = map.latLngToContainerPoint([mapY, mapX]);
        } else {
          container = map.getCanvasContainer
            ? map.getCanvasContainer()
            : document.querySelector('.mapboxgl-canvas-container, .maplibregl-canvas-container');
          playerPt = map.project([mapX, mapY]);
        }
      } catch (_) {
        return [];
      }
      if (!container || !playerPt || !Number.isFinite(playerPt.x) || !Number.isFinite(playerPt.y)) return [];
      const containerRect = container.getBoundingClientRect();

      function normalizeColor(c) {
        if (!c || typeof c !== 'string') return null;
        const t = c.trim().toLowerCase();
        if (!t || t === 'transparent' || t === 'none' || t === 'inherit' || t === 'currentcolor') return null;
        if (t === 'rgba(0, 0, 0, 0)' || t === 'rgba(0,0,0,0)') return null;
        if (t === 'rgb(255, 255, 255)' || t === 'rgb(255,255,255)' || t === '#fff' || t === '#ffffff') return null;
        if (t === 'rgb(0, 0, 0)' || t === 'rgb(0,0,0)' || t === '#000' || t === '#000000') return null;
        return c.trim();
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
            const sNorm = normalizeColor(scs.fill) || normalizeColor(scs.stroke) || normalizeColor(svgShape.getAttribute('fill')) || normalizeColor(svgShape.getAttribute('stroke'));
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
                const data = ctx.getImageData(0, 0, 16, 16).data;
                let r = 0, g = 0, b = 0, count = 0;
                for (let k = 0; k < data.length; k += 4) {
                  const a = data[k + 3];
                  if (a > 80) {
                    const dr = data[k], dg = data[k + 1], db = data[k + 2];
                    if (!(dr > 240 && dg > 240 && db > 240) && !(dr < 15 && dg < 15 && db < 15)) {
                      r += dr; g += dg; b += db; count++;
                    }
                  }
                }
                if (count > 0) {
                  return 'rgb(' + Math.round(r / count) + ', ' + Math.round(g / count) + ', ' + Math.round(b / count) + ')';
                }
              }
            } catch (_) {}
          }
        } catch (_) {}
        return null;
      }

      function isElementActive(el) {
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          const op = parseFloat(cs.opacity);
          if (Number.isFinite(op) && op <= 0.05) return false;
          const cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
          if (cls.includes('collected') || cls.includes('found') || cls.includes('disabled') || cls.includes('hidden')) return false;
          if (el.getAttribute('data-collected') === 'true' || el.getAttribute('data-found') === 'true') return false;
          if (Number.isFinite(op) && op < 0.45) return false;
          return true;
        } catch (_) {
          return true;
        }
      }

      const results = [];
      const seenIds = new Set();
      const domSelector = detected.engine === 'leaflet'
        ? '.leaflet-marker-icon, .leaflet-interactive'
        : '.maplibregl-marker, .mapboxgl-marker';

      const domEls = container.querySelectorAll(domSelector);
      for (let i = 0; i < domEls.length; i++) {
        const el = domEls[i];
        if (el === leafletCustomEl || el === mapboxCustomEl || el.classList.contains('glm-player-pin') || (el.closest && el.closest('.glm-player-pin'))) {
          continue;
        }
        if (onlyActive && !isElementActive(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const mx = (rect.left + rect.width / 2) - containerRect.left;
        const my = (rect.top + rect.height / 2) - containerRect.top;
        const dist = Math.hypot(mx - playerPt.x, my - playerPt.y);
        if (dist <= radiusPx) {
          const label = (el.getAttribute('title') || el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('data-title') || '').trim() || 'Marcação próxima';
          const id = 'dom:' + Math.round(mx) + ':' + Math.round(my) + ':' + label;
          if (!seenIds.has(id)) {
            seenIds.add(id);
            results.push({ id, label, distancePx: Math.round(dist), color: extractDomColor(el) });
          }
        }
      }

      if (detected.engine === 'mapbox' && typeof map.queryRenderedFeatures === 'function') {
        try {
          const bbox = [
            [playerPt.x - radiusPx, playerPt.y - radiusPx],
            [playerPt.x + radiusPx, playerPt.y + radiusPx]
          ];
          const features = map.queryRenderedFeatures(bbox) || [];
          for (let i = 0; i < features.length; i++) {
            const f = features[i];
            if (!f || !f.geometry || f.geometry.type !== 'Point' || !Array.isArray(f.geometry.coordinates)) continue;
            const props = f.properties || {};
            const layer = f.layer || {};
            if (onlyActive) {
              if (props.collected === true || props.found === true || props.hidden === true || props.active === false) continue;
              if (f.state && (f.state.collected || f.state.found || f.state.hidden)) continue;
              if (layer.layout && layer.layout.visibility === 'none') continue;
            }
            const coords = f.geometry.coordinates;
            const pt = map.project([coords[0], coords[1]]);
            const dist = Math.hypot(pt.x - playerPt.x, pt.y - playerPt.y);
            if (dist <= radiusPx) {
              const label = String(props.name || props.title || props.label || props.category || props.type || layer.id || 'Evento próximo').trim();
              const id = 'gl:' + String(f.id || (coords[0].toFixed(3) + ',' + coords[1].toFixed(3))) + ':' + label;
              if (!seenIds.has(id)) {
                seenIds.add(id);
                const paint = layer.paint || {};
                const rawColor = props.color || props.markerColor || paint['circle-color'] || paint['circle-stroke-color'] || paint['icon-color'] || paint['text-color'];
                const color = typeof rawColor === 'string' ? normalizeColor(rawColor) : null;
                results.push({ id, label, distancePx: Math.round(dist), color });
              }
            }
          }
        } catch (_) {}
      }

      results.sort((a, b) => a.distancePx - b.distancePx);
      return results.slice(0, 5);
    }
  };
})();
`;

export class MapViewManager {
  private mapView: WebContentsView | null = null;
  private toastView: WebContentsView | null = null;
  private toastTimer: NodeJS.Timeout | null = null;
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

    this.mainWindow.contentView.addChildView(this.mapView);
    this.updateBounds();
    return this.mapView;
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
      if (info.detected) {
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
    const frames = this.mapView.webContents.mainFrame.framesInSubtree;
    let lastFallback: T | null = null;
    for (const frame of frames) {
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
            console.log(
              `[MapView] Fetch intercepted: url=${request?.url ?? 'unknown'} status=${responseStatusCode} hits=${hits} len=${code.length}`
            );
            await view.webContents.debugger.sendCommand('Fetch.fulfillRequest', {
              requestId,
              responseCode: responseStatusCode,
              responseHeaders,
              body: Buffer.from(code, 'utf8').toString('base64')
            });
            return;
          }
          console.log(
            `[MapView] Fetch skipped: url=${request?.url ?? 'unknown'} status=${responseStatusCode}`
          );
        } catch (err) {
          console.warn('[MapView] Fetch intercept error:', err);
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
      console.error('[MapView] Debugger hook error:', err);
    }
  }

  async loadUrl(url: string): Promise<boolean> {
    const trimmed = url.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return false;
    }
    const view = this.ensureView();
    await this.ensureEarlyDebuggerHook(view);
    view.setVisible(true);
    this.updateBounds();
    console.log('[MapView] loadURL:', trimmed);
    // Inicia o carregamento imediatamente sem bloquear o 1º clique esperando todos os iframes/anúncios
    void view.webContents.loadURL(trimmed).catch((err) => {
      const e = err as { code?: string; errno?: number };
      if (e?.code !== 'ERR_ABORTED' && e?.errno !== -3) {
        console.error('[MapView] loadURL error:', err);
      }
    });
    return true;
  }

  setVisible(visible: boolean): void {
    if (this.mapView && !this.mainWindow.isDestroyed()) {
      this.mapView.setVisible(visible);
    }
  }

  async getEngineInfo(): Promise<MapEngineInfo> {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return { detected: false, engine: 'none', diagnostic: 'mapView não carregada' };
    }
    const mainFrame = this.mapView.webContents.mainFrame;
    const frames = mainFrame.framesInSubtree;
    let mainFallback: MapEngineInfo | null = null;
    let lastError = '';

    for (const frame of frames) {
      const frameUrl = frame.url || '';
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
    console.warn('[MapView] Engine não detectada:', fallback.diagnostic);
    return fallback;
  }

  async showToast(message: string, borderColor?: string): Promise<boolean> {
    if (this.mainWindow.isDestroyed()) {
      return false;
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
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
        if (url.endsWith('#close')) {
          this.hideToast();
        }
      });
    }

    try {
      this.mainWindow.contentView.removeChildView(this.toastView);
    } catch {
      // Ainda não adicionado
    }
    this.mainWindow.contentView.addChildView(this.toastView);
    this.updateToastBounds();
    this.toastView.setVisible(true);

    const escaped = message
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const safeBorder =
      borderColor && /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla)\([0-9.,\s%]+\))$/.test(borderColor.trim())
        ? borderColor.trim()
        : '#38bdf8';

    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      @keyframes slideUp { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }
      html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; height: 100%; display: flex; align-items: flex-end; justify-content: center; font-family: system-ui, -apple-system, sans-serif; }
      .toast { margin-bottom: 8px; background: rgba(19, 26, 38, 0.97); color: #eef2f8; border: 2px solid ${safeBorder}; border-radius: 10px; padding: 9px 14px; font-size: 13px; line-height: 1.35; box-shadow: 0 10px 26px rgba(0,0,0,0.65); display: flex; align-items: center; gap: 12px; max-width: calc(100vw - 24px); animation: slideUp 0.2s ease-out; }
      button { background: transparent; border: 0; color: #93a3bd; font-size: 18px; line-height: 1; cursor: pointer; padding: 0 2px; }
    </style></head><body><div class="toast"><span>${escaped}</span><button onclick="location.hash='close'">×</button></div></body></html>`;

    try {
      await this.toastView.webContents.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
      );
    } catch (err) {
      const e = err as { code?: string; errno?: number };
      if (e?.code !== 'ERR_ABORTED' && e?.errno !== -3) {
        throw err;
      }
    }

    this.toastTimer = setTimeout(() => {
      this.hideToast();
    }, 3600);
    return true;
  }

  private hideToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.toastView && !this.mainWindow.isDestroyed()) {
      this.toastView.setVisible(false);
    }
  }

  private updateToastBounds(): void {
    if (!this.toastView || this.mainWindow.isDestroyed()) {
      return;
    }
    const [width, height] = this.mainWindow.getContentSize();
    const toastW = Math.min(560, Math.max(260, width - 32));
    const toastH = 66;
    this.toastView.setBounds({
      x: Math.round((width - toastW) / 2),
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

  setIcon(payload: { iconDataUrl: string; anchorBottom?: boolean }): void {
    if (!this.mapView) {
      return;
    }
    void this.runOnPage(`window.__glmApi.setIcon(${JSON.stringify(payload)})`);
  }

  async plotTestMarker(payload: { iconDataUrl: string; anchorBottom?: boolean }): Promise<boolean> {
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
    radiusPx: number;
    onlyActive: boolean;
  }): Promise<Array<{ id: string; label: string; distancePx: number; color: string | null }>> {
    if (!this.mapView) {
      return [];
    }
    const res = await this.runOnPage<Array<{ id: string; label: string; distancePx: number; color: string | null }>>(
      `window.__glmApi.findNearbyMarkers(${JSON.stringify(payload)})`
    );
    return Array.isArray(res) ? res : [];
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
      console.log('[MapView] DOM Summary:', JSON.stringify(summary, null, 2));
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

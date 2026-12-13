import { ipcRenderer, webFrame } from 'electron';

// Hook antecipado em document-start para capturar instâncias Leaflet / Mapbox (inclusive UMD global.L = {})
const EARLY_MAP_HOOK = `
(function() {
  if (window.__glmEarlyHook) return;
  window.__glmEarlyHook = true;

  function hookLeaflet(L) {
    if (!L || !L.Map || L.Map.prototype.__glmHooked) return;
    const origInit = L.Map.prototype.initialize;
    L.Map.prototype.initialize = function(...args) {
      const res = origInit.apply(this, args);
      window.__glmLeafletMap = this;
      return res;
    };
    L.Map.prototype.__glmHooked = true;
  }

  function watchLeafletObj(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (obj.Map) {
      hookLeaflet(obj);
      return;
    }
    try {
      let cachedMap = obj.Map;
      Object.defineProperty(obj, 'Map', {
        configurable: true,
        enumerable: true,
        get() { return cachedMap; },
        set(val) {
          cachedMap = val;
          hookLeaflet(obj);
        }
      });
    } catch (_) {}
  }

  let cachedL = window.L;
  if (cachedL) watchLeafletObj(cachedL);
  try {
    Object.defineProperty(window, 'L', {
      configurable: true,
      enumerable: true,
      get() { return cachedL; },
      set(val) {
        cachedL = val;
        watchLeafletObj(val);
      }
    });
  } catch (_) {}

  function hookMapbox(lib) {
    if (!lib || !lib.Map || lib.Map.__glmHooked) return;
    const OrigMap = lib.Map;
    lib.Map = new Proxy(OrigMap, {
      construct(target, args, newTarget) {
        const instance = Reflect.construct(target, args, newTarget);
        window.__glmMapboxMap = instance;
        return instance;
      }
    });
    lib.Map.__glmHooked = true;
  }

  function watchMapboxObj(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (obj.Map) {
      hookMapbox(obj);
      return;
    }
    try {
      let cachedMap = obj.Map;
      Object.defineProperty(obj, 'Map', {
        configurable: true,
        enumerable: true,
        get() { return cachedMap; },
        set(val) {
          cachedMap = val;
          hookMapbox(obj);
        }
      });
    } catch (_) {}
  }

  ['mapboxgl', 'maplibregl'].forEach((prop) => {
    let cached = window[prop];
    if (cached) watchMapboxObj(cached);
    try {
      Object.defineProperty(window, prop, {
        configurable: true,
        enumerable: true,
        get() { return cached; },
        set(val) {
          cached = val;
          watchMapboxObj(val);
        }
      });
    } catch (_) {}
  });
})();
`;

void webFrame.executeJavaScript(EARLY_MAP_HOOK).catch(() => undefined);

// Ponte entre o contexto da página do mapa e o Electron Main
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.source !== 'glm-page') {
    return;
  }
  if (event.data.type === 'marker-dragged') {
    ipcRenderer.send('glm:marker-dragged', {
      mapX: Number(event.data.mapX),
      mapY: Number(event.data.mapY)
    });
  } else if (event.data.type === 'proximity-recheck') {
    ipcRenderer.send('glm:proximity-recheck');
  }
});

import { ipcRenderer, webFrame } from 'electron';

// Hook antecipado em document-start para capturar Leaflet / Mapbox / MapLibre ESM
// (JeanRopke GTASA/GTA3 não expõe window.maplibregl — só _canvasContainer na instância)
const EARLY_MAP_HOOK = `
(function() {
  if (window.__glmEarlyHook) return;
  window.__glmEarlyHook = true;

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
    window.__glmMapboxMap = inst;
    return true;
  }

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

  // MapLibre/Mapbox ESM/Rolldown (sem global maplibregl) — captura ao setar _canvasContainer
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
            restoreBind();
          }
        }
      }
    });
    window.__glmCanvasHookInstalled = true;
  } catch (_) {}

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
        claimMapbox(instance);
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

  // JeanRopke SPA pode criar o mapa depois dos 10s — manter hook até capturar
  setTimeout(function() {
    if (!window.__glmMapboxMap && !window.__glmLeafletMap) return;
    try { delete Object.prototype._canvasContainer; } catch (_) {}
    restoreBind();
  }, 60000);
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

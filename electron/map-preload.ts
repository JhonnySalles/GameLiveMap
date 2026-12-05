import { ipcRenderer, webFrame } from 'electron';

/**
 * Script injetado no contexto da página do mapa (JeanRopke / MapGenie).
 * Repassa a posição diretamente para a API nativa do mapa (Leaflet L.marker / Mapbox Marker)
 * usando o ícone PNG selecionado pelo usuário e registra listener de arraste (dragend)
 * para recalibrar os pontos em relação à memória.
 */
const PAGE_INJECTED_SCRIPT = `
(function() {
  if (window.__glmHookInstalled) return;
  window.__glmHookInstalled = true;

  let leafletMap = null;
  let leafletMarker = null;
  let mapboxMap = null;
  let mapboxMarker = null;
  let mapboxImgEl = null;
  let lastPos = null;
  let currentIconDataUrl = '';
  let currentAnchorBottom = false;

  function hookLeaflet(L) {
    if (!L || !L.Map || L.Map.prototype.__glmHooked) return;
    const origInit = L.Map.prototype.initialize;
    L.Map.prototype.initialize = function(...args) {
      const res = origInit.apply(this, args);
      leafletMap = this;
      window.__glmLeafletMap = this;
      return res;
    };
    L.Map.prototype.__glmHooked = true;
  }

  let cachedL = window.L;
  if (cachedL) hookLeaflet(cachedL);
  try {
    Object.defineProperty(window, 'L', {
      configurable: true,
      enumerable: true,
      get() { return cachedL; },
      set(val) {
        cachedL = val;
        hookLeaflet(val);
      }
    });
  } catch (_) {}

  function hookMapboxLib(lib) {
    if (!lib || !lib.Map || lib.Map.__glmHooked) return;
    const OrigMap = lib.Map;
    lib.Map = new Proxy(OrigMap, {
      construct(target, args, newTarget) {
        const instance = Reflect.construct(target, args, newTarget);
        mapboxMap = instance;
        window.__glmMapboxMap = instance;
        return instance;
      }
    });
    lib.Map.__glmHooked = true;
  }

  ['mapboxgl', 'maplibregl'].forEach((prop) => {
    let cached = window[prop];
    if (cached) hookMapboxLib(cached);
    try {
      Object.defineProperty(window, prop, {
        configurable: true,
        enumerable: true,
        get() { return cached; },
        set(val) {
          cached = val;
          hookMapboxLib(val);
        }
      });
    } catch (_) {}
  });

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

  function ensureLeafletMarker(pos) {
    const map = leafletMap || window.__glmLeafletMap;
    if (!map || !window.L) return false;
    const latLng = [pos.mapY, pos.mapX];
    if (!leafletMarker) {
      leafletMarker = window.L.marker(latLng, {
        icon: buildLeafletIcon(window.L, pos.angle),
        draggable: true,
        autoPan: true,
        zIndexOffset: 9999
      }).addTo(map);
      leafletMarker.bindTooltip('Jogador (Arraste para ajustar)', { direction: 'top' });
      leafletMarker.on('dragend', function() {
        const ll = leafletMarker.getLatLng();
        lastPos = { mapX: ll.lng, mapY: ll.lat, angle: pos.angle };
        window.postMessage({ source: 'glm-page', type: 'marker-dragged', mapX: ll.lng, mapY: ll.lat }, '*');
      });
    } else {
      leafletMarker.setLatLng(latLng);
      leafletMarker.setIcon(buildLeafletIcon(window.L, pos.angle));
    }
    return true;
  }

  function ensureMapboxMarker(pos) {
    const map = mapboxMap || window.__glmMapboxMap;
    const mb = window.mapboxgl || window.maplibregl;
    if (!map || !mb || !mb.Marker) return false;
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

      mapboxMarker.on('dragend', function() {
        const ll = mapboxMarker.getLngLat();
        lastPos = { mapX: ll.lng, mapY: ll.lat, angle: pos.angle };
        window.postMessage({ source: 'glm-page', type: 'marker-dragged', mapX: ll.lng, mapY: ll.lat }, '*');
      });
    } else {
      mapboxMarker.setLngLat([pos.mapX, pos.mapY]);
      if (mapboxImgEl && currentIconDataUrl) {
        mapboxImgEl.src = currentIconDataUrl;
      }
    }
    return true;
  }

  function applyPosition(pos) {
    lastPos = pos;
    if (!ensureLeafletMarker(pos)) {
      ensureMapboxMarker(pos);
    }
  }

  window.addEventListener('message', function(ev) {
    if (!ev.data || ev.data.source !== 'glm-preload') return;
    if (ev.data.type === 'update-marker') {
      const p = ev.data.payload;
      if (p.iconDataUrl) currentIconDataUrl = p.iconDataUrl;
      if (typeof p.anchorBottom === 'boolean') currentAnchorBottom = p.anchorBottom;
      applyPosition(p);
    } else if (ev.data.type === 'set-icon') {
      currentIconDataUrl = ev.data.payload.iconDataUrl || '';
      currentAnchorBottom = !!ev.data.payload.anchorBottom;
      if (leafletMarker && window.L) {
        leafletMarker.setIcon(buildLeafletIcon(window.L, lastPos && lastPos.angle));
      }
      if (mapboxImgEl && currentIconDataUrl) {
        mapboxImgEl.src = currentIconDataUrl;
      }
    } else if (ev.data.type === 'plot-test-marker') {
      if (ev.data.payload.iconDataUrl) currentIconDataUrl = ev.data.payload.iconDataUrl;
      currentAnchorBottom = !!ev.data.payload.anchorBottom;
      const lMap = leafletMap || window.__glmLeafletMap;
      if (lMap && lMap.getCenter) {
        const c = lMap.getCenter();
        applyPosition({ mapX: c.lng, mapY: c.lat });
        return;
      }
      const mMap = mapboxMap || window.__glmMapboxMap;
      if (mMap && mMap.getCenter) {
        const c = mMap.getCenter();
        applyPosition({ mapX: c.lng, mapY: c.lat });
      }
    } else if (ev.data.type === 'center-player' && lastPos) {
      const lMap = leafletMap || window.__glmLeafletMap;
      if (lMap && lMap.setView) {
        lMap.flyTo ? lMap.flyTo([lastPos.mapY, lastPos.mapX], lMap.getZoom()) : lMap.setView([lastPos.mapY, lastPos.mapX]);
      } else {
        const mMap = mapboxMap || window.__glmMapboxMap;
        if (mMap && mMap.flyTo) {
          mMap.flyTo({ center: [lastPos.mapX, lastPos.mapY] });
        }
      }
    }
  });
})();
`;

void webFrame.executeJavaScript(PAGE_INJECTED_SCRIPT);

ipcRenderer.on(
  'glm:update-marker',
  (
    _event,
    payload: {
      mapX: number;
      mapY: number;
      angle?: number;
      iconDataUrl?: string;
      anchorBottom?: boolean;
    }
  ) => {
    window.postMessage({ source: 'glm-preload', type: 'update-marker', payload }, '*');
  }
);

ipcRenderer.on(
  'glm:set-icon',
  (_event, payload: { iconDataUrl: string; anchorBottom?: boolean }) => {
    window.postMessage({ source: 'glm-preload', type: 'set-icon', payload }, '*');
  }
);

ipcRenderer.on(
  'glm:plot-test-marker',
  (_event, payload: { iconDataUrl: string; anchorBottom?: boolean }) => {
    window.postMessage({ source: 'glm-preload', type: 'plot-test-marker', payload }, '*');
  }
);

ipcRenderer.on('glm:center-player', () => {
  window.postMessage({ source: 'glm-preload', type: 'center-player' }, '*');
});

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.source !== 'glm-page') {
    return;
  }
  if (event.data.type === 'marker-dragged') {
    ipcRenderer.send('glm:marker-dragged', {
      mapX: Number(event.data.mapX),
      mapY: Number(event.data.mapY)
    });
  }
});

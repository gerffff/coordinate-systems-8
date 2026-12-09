const UNIVERSITY = { lat: 50.42891, lon: 30.47708 };
const PERSONAL_EPS = 100; // 50 + 5 * student number 10
const PERSONAL_RADIUS = 400; // 300 + 10 * student number 10

const map = L.map('map').setView([UNIVERSITY.lat, UNIVERSITY.lon], 15);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const areasLayer = L.geoJSON(null, {
  style: (feature) => ({
    color: feature.properties.kind === 'парк' ? '#34834d' : '#7046a5',
    fillColor: feature.properties.kind === 'парк' ? '#72c486' : '#a889d2',
    weight: 2,
    opacity: 0.9,
    fillOpacity: 0.23
  }),
  onEachFeature: (feature, layer) => {
    const p = feature.properties || {};
    layer.bindPopup(`<b>${escapeHtml(p.name || 'Без назви')}</b><br>${escapeHtml(p.kind || '')}<br>Площа: ${Number(p.area_m2 || 0).toLocaleString('uk-UA')} м²`);
  }
}).addTo(map);

const clusterLayer = L.layerGroup().addTo(map);
const withinLayer = L.layerGroup().addTo(map);

function getJson(url) {
  return fetch(url).then(async (response) => {
    let data;
    try { data = await response.json(); }
    catch { throw new Error(`Сервер повернув не JSON (HTTP ${response.status}).`); }
    if (!response.ok) throw new Error(data.error || `Помилка сервера: HTTP ${response.status}`);
    return data;
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function clusterColor(cluster) {
  if (cluster === null || cluster === undefined) return '#858b91';
  const colors = ['#e45756', '#4c78a8', '#f2a541', '#54a66b', '#9b72b0', '#2aa6a1', '#d46a9b', '#7b8d42', '#b07d4f', '#5570c6', '#c65b37', '#5e9c91'];
  return colors[Math.abs(Number(cluster)) % colors.length];
}

async function loadAreas() {
  try {
    const data = await getJson('/api/areas');
    areasLayer.clearLayers();
    areasLayer.addData(data);
  } catch (error) {
    document.getElementById('connectionStatus').textContent = error.message;
    document.getElementById('connectionStatus').className = 'status error';
  }
}

async function loadClusters() {
  const eps = document.getElementById('eps').value;
  const info = document.getElementById('clusterInfo');
  info.textContent = 'Завантаження…';

  try {
    const data = await getJson(`/api/clusters?eps=${encodeURIComponent(eps)}`);
    clusterLayer.clearLayers();

    const clusters = new Set();
    let noise = 0;
    for (const feature of data.features) {
      const cluster = feature.properties?.cluster;
      if (cluster === null || cluster === undefined) noise++;
      else clusters.add(cluster);
    }

    L.geoJSON(data, {
      pointToLayer: (feature, latlng) => L.circleMarker(latlng, {
        radius: 6,
        color: '#ffffff',
        weight: 1,
        fillColor: clusterColor(feature.properties?.cluster),
        fillOpacity: 0.9
      }),
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        const name = p.name || 'без назви';
        const cluster = p.cluster === null || p.cluster === undefined ? 'шум' : `кластер ${p.cluster}`;
        layer.bindTooltip(`${escapeHtml(name)}, ${escapeHtml(p.category || '')}, ${escapeHtml(cluster)}`);
      }
    }).addTo(clusterLayer);

    info.textContent = `eps: ${eps} м; закладів: ${data.features.length}; кластерів: ${clusters.size}; точок шуму: ${noise}.`;
  } catch (error) {
    clusterLayer.clearLayers();
    info.textContent = error.message;
  }
}

async function showWithin(lat, lon) {
  const radiusInput = document.getElementById('radius');
  const radius = radiusInput.value.trim();
  const info = document.getElementById('withinInfo');
  const list = document.getElementById('withinList');
  info.textContent = 'Пошук…';
  list.replaceChildren();
  withinLayer.clearLayers();

  try {
    const query = new URLSearchParams({ lat: String(lat), lon: String(lon), r: radius });
    const data = await getJson(`/api/within?${query.toString()}`);
    const r = Number(radius);

    L.circle([lat, lon], {
      radius: r,
      color: '#d04444',
      weight: 2,
      fillColor: '#ef7777',
      fillOpacity: 0.08
    }).addTo(withinLayer);

    L.geoJSON(data, {
      pointToLayer: (_feature, latlng) => L.circleMarker(latlng, {
        radius: 8,
        color: '#8e2020',
        weight: 2,
        fillColor: '#ffcf45',
        fillOpacity: 0.95
      }),
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        layer.bindPopup(`<b>${escapeHtml(p.name || 'без назви')}</b><br>${escapeHtml(p.category || '')}<br>${Number(p.distance_m).toLocaleString('uk-UA')} м`);
      }
    }).addTo(withinLayer);

    info.textContent = `У радіусі ${r} м знайдено об’єктів: ${data.features.length}.`;
    for (const feature of data.features.slice(0, 10)) {
      const p = feature.properties || {};
      const li = document.createElement('li');
      li.textContent = `${p.name || 'без назви'} — ${p.category || ''}, ${p.distance_m} м`;
      list.appendChild(li);
    }
  } catch (error) {
    info.textContent = error.message;
  }
}

function addLegend() {
  const legend = L.control({ position: 'bottomright' });
  legend.onAdd = () => {
    const div = L.DomUtil.create('div', 'map-legend');
    div.innerHTML = `
      <div><b>Легенда</b></div>
      <div class="legend-row"><span class="legend-swatch legend-square" style="background:#72c486"></span> Парки</div>
      <div class="legend-row"><span class="legend-swatch legend-square" style="background:#a889d2"></span> Території університетів</div>
      <div class="legend-row"><span class="legend-swatch" style="background:#858b91"></span> Заклади — шум DBSCAN</div>
      <div class="legend-row"><span class="legend-swatch" style="background:#4c78a8"></span> Кольорові точки — кластери</div>
      <div class="legend-row"><span class="legend-swatch" style="background:#ffcf45"></span> Кільця — знайдені об’єкти</div>
      <div class="legend-row"><span class="legend-swatch" style="background:#ef7777"></span> Коло заданого радіуса</div>`;
    L.DomEvent.disableClickPropagation(div);
    return div;
  };
  legend.addTo(map);
}

L.control.layers(null, {
  'Полігони парків та університетів': areasLayer,
  'Заклади за кластерами': clusterLayer,
  'Пошук об’єктів у радіусі': withinLayer
}, { collapsed: false }).addTo(map);
addLegend();

map.on('click', (event) => showWithin(event.latlng.lat, event.latlng.lng));
document.getElementById('eps').addEventListener('change', loadClusters);
document.getElementById('universityButton').addEventListener('click', () => {
  showWithin(UNIVERSITY.lat, UNIVERSITY.lon);
  map.setView([UNIVERSITY.lat, UNIVERSITY.lon], 16);
});

document.getElementById('radius').value = PERSONAL_RADIUS;
document.getElementById('eps').value = String(PERSONAL_EPS);

Promise.all([loadAreas(), loadClusters()]).then(async () => {
  try {
    await getJson('/api/health');
    const status = document.getElementById('connectionStatus');
    status.textContent = 'Базу даних підключено';
    status.className = 'status ok';
  } catch (error) {
    const status = document.getElementById('connectionStatus');
    status.textContent = error.message;
    status.className = 'status error';
  }
});

const express = require('express');
const path = require('node:path');
const { Pool } = require('pg');

const app = express();
const PORT = Number(process.env.PORT || 21703);
const pool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 21702),
  database: process.env.PGDATABASE || 'postgres',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'lab',
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

app.use(express.static(path.join(__dirname, 'public')));

function parsePositiveNumber(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function parseCoordinate(value, min, max) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function toFeatureCollection(rows) {
  return {
    type: 'FeatureCollection',
    features: rows.map((row) => ({
      type: 'Feature',
      properties: row.properties,
      geometry: row.geometry
    }))
  };
}

app.get('/api/areas', async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT name, kind,
             round(ST_Area(geom::geography))::integer AS area_m2,
             ST_AsGeoJSON(geom)::json AS geometry
      FROM areas
      ORDER BY kind, name
    `);

    res.json(toFeatureCollection(rows.map((row) => ({
      properties: { name: row.name, kind: row.kind, area_m2: row.area_m2 },
      geometry: row.geometry
    }))));
  } catch (error) {
    console.error('GET /api/areas:', error);
    res.status(500).json({ error: 'Не вдалося завантажити полігони: ' + error.message });
  }
});

app.get('/api/clusters', async (req, res) => {
  const eps = parsePositiveNumber(req.query.eps);
  if (eps === null) {
    return res.status(400).json({ error: 'Параметр eps має бути скінченним додатним числом.' });
  }

  try {
    const { rows } = await pool.query(`
      WITH clustered AS (
        SELECT p.name, p.category, p.geom,
               ST_ClusterDBSCAN(
                 ST_Transform(p.geom::geometry, 32636),
                 eps := $1::double precision,
                 minpoints := 5
               ) OVER () AS cluster
        FROM places AS p
        WHERE p.category IN ('кафе', 'ресторан', 'фастфуд', 'магазин')
      )
      SELECT name, category, cluster,
             ST_AsGeoJSON(geom::geometry)::json AS geometry
      FROM clustered
      ORDER BY category, name NULLS LAST
    `, [eps]);

    res.json(toFeatureCollection(rows.map((row) => ({
      properties: { name: row.name, category: row.category, cluster: row.cluster },
      geometry: row.geometry
    }))));
  } catch (error) {
    console.error('GET /api/clusters:', error);
    res.status(500).json({ error: 'Не вдалося виконати кластеризацію: ' + error.message });
  }
});

app.get('/api/within', async (req, res) => {
  const lat = parseCoordinate(req.query.lat, -90, 90);
  const lon = parseCoordinate(req.query.lon, -180, 180);
  const radius = parsePositiveNumber(req.query.r);

  if (lat === null || lon === null || radius === null) {
    return res.status(400).json({
      error: 'Потрібні коректні параметри: lat від -90 до 90, lon від -180 до 180, r — скінченне додатне число.'
    });
  }

  try {
    const { rows } = await pool.query(`
      WITH origin AS (
        SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography AS geom
      )
      SELECT p.name, p.category,
             round(ST_Distance(p.geom, origin.geom))::integer AS distance_m,
             ST_AsGeoJSON(p.geom::geometry)::json AS geometry
      FROM places AS p
      CROSS JOIN origin
      WHERE ST_DWithin(p.geom, origin.geom, $3::double precision)
      ORDER BY ST_Distance(p.geom, origin.geom), p.id
    `, [lat, lon, radius]);

    res.json({
      type: 'FeatureCollection',
      radius_m: radius,
      center: { lat, lon },
      features: rows.map((row) => ({
        type: 'Feature',
        properties: {
          name: row.name,
          category: row.category,
          distance_m: row.distance_m
        },
        geometry: row.geometry
      }))
    });
  } catch (error) {
    console.error('GET /api/within:', error);
    res.status(500).json({ error: 'Не вдалося знайти об’єкти в радіусі: ' + error.message });
  }
});

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, database: 'connected' });
  } catch (error) {
    res.status(503).json({ ok: false, error: error.message });
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Внутрішня помилка сервера.' });
});

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`Web-map server listening at http://localhost:${PORT}`);
  console.log(`PostGIS: ${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 21702}`);
});

async function shutdown() {
  server.close();
  await pool.end();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

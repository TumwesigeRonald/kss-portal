/**
 * routes/verify.routes.js — Report card authenticity verification.
 *
 * Every printed report card carries a QR code that opens
 *   <site>/verify.html?ref=<REF>
 * The page calls GET /api/verify/:ref (PUBLIC — parents scan with a phone,
 * no login) and shows the headline result the school issued for that
 * learner/term. It deliberately exposes only a small snapshot (name,
 * class, term, average, overall achievement, promotion outcome), never
 * individual subject marks, comments or fee data.
 *
 * REF is a random, unguessable code (not derived from the student ID), so
 * nobody can enumerate learners by trying IDs. One row per
 * (student, term, year): re-generating a card keeps the SAME ref (so
 * already-printed QR codes keep working) and refreshes the snapshot.
 *
 * POST /api/verify/issue is staff-only (Administrator / Teacher).
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

// Created on first use so the feature works even if `npm run migrate`
// hasn't been re-run since this table was added (also in schema.sql).
let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = db.query(`
      CREATE TABLE IF NOT EXISTS report_verifications (
        ref         TEXT PRIMARY KEY,
        student_id  TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
        term        TEXT NOT NULL,
        year        INTEGER NOT NULL,
        snapshot    JSONB NOT NULL DEFAULT '{}'::jsonb,
        issued_by   TEXT,
        issued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (student_id, term, year)
      )
    `).catch((err) => { tableReady = null; throw err; });
  }
  return tableReady;
}

// 10 chars from an unambiguous alphabet (no 0/O/1/I) ≈ 50 bits.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRef() {
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

function cleanSnapshot(s = {}) {
  const str = (v, n = 120) => (v === null || v === undefined ? null : String(v).slice(0, n));
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  return {
    name: str(s.name),
    class: str(s.class, 20),
    averageScore: num(s.averageScore),
    overallScore: num(s.overallScore),
    overallIdentifier: str(s.overallIdentifier, 30),
    totalPoints: num(s.totalPoints),
    subjectsGraded: num(s.subjectsGraded),
    promotion: s.promotion && typeof s.promotion === 'object'
      ? { status: str(s.promotion.status, 20), nextClass: str(s.promotion.nextClass, 20) }
      : null
  };
}

// POST /api/verify/issue — body: { items: [{ studentId, term, year, snapshot }] }
// Returns: { refs: { "<studentId>": "<REF>" } }
router.post('/issue', authenticate, requireRole('Administrator', 'Teacher'), asyncHandler(async (req, res) => {
  const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
  if (items.length === 0) return res.status(400).json({ message: 'items is required.' });
  if (items.length > 500) return res.status(400).json({ message: 'Too many items in one request (max 500).' });
  await ensureTable();

  const refs = {};
  const issuedBy = String(req.user.username || req.user.role || '').slice(0, 80);
  for (const it of items) {
    const studentId = String(it.studentId || '');
    const term = String(it.term || '');
    const year = Number(it.year);
    if (!studentId || !term || !Number.isInteger(year)) continue;
    const snapshot = JSON.stringify(cleanSnapshot(it.snapshot));
    // Retry on the (astronomically unlikely) ref collision.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { rows } = await db.query(
          `INSERT INTO report_verifications (ref, student_id, term, year, snapshot, issued_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)
           ON CONFLICT (student_id, term, year)
           DO UPDATE SET snapshot = EXCLUDED.snapshot, updated_at = now()
           RETURNING ref`,
          [newRef(), studentId, term, year, snapshot, issuedBy]
        );
        refs[studentId] = rows[0].ref;
        break;
      } catch (err) {
        // 23505 on the ref PK → try a fresh ref; 23503 = unknown student → skip.
        if (err.code === '23503') break;
        if (err.code !== '23505' || attempt === 2) throw err;
      }
    }
  }
  res.json({ refs });
}));

// GET /api/verify/:ref — PUBLIC.
router.get('/:ref', asyncHandler(async (req, res) => {
  const ref = String(req.params.ref || '').toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(ref)) {
    return res.status(404).json({ valid: false, message: 'Invalid reference.' });
  }
  await ensureTable();
  const { rows } = await db.query(
    `SELECT v.ref, v.student_id AS "studentId", v.term, v.year, v.snapshot,
            v.issued_at AS "issuedAt", v.updated_at AS "updatedAt", s.name AS "currentName"
     FROM report_verifications v JOIN students s ON s.id = v.student_id
     WHERE v.ref = $1`,
    [ref]
  );
  if (rows.length === 0) {
    return res.status(404).json({ valid: false, message: 'No report card matches this reference.' });
  }
  const r = rows[0];
  res.set('Cache-Control', 'no-store');
  res.json({
    valid: true,
    ref: r.ref,
    studentId: r.studentId,
    name: (r.snapshot && r.snapshot.name) || r.currentName,
    term: r.term,
    year: r.year,
    snapshot: r.snapshot,
    issuedAt: r.issuedAt,
    updatedAt: r.updatedAt
  });
}));

module.exports = router;

/**
 * tooling/portal/server/routes/notes.mjs
 *
 * Atomic route module: contextual feedback pin notes CRUD (/api/portal/notes).
 */

import fs from 'node:fs';
import path from 'node:path';
import { readBody, sendJson } from './http.mjs';

export async function handleNotesRoutes({ req, res, pathname, parsedUrl, rootDir, notesPath }) {
  if (pathname !== '/api/portal/notes') return false;

  const resolvedNotesPath = notesPath || path.join(rootDir, 'docs', 'infra', 'portal-notes.json');
  const readNotes = () => {
    try {
      return fs.existsSync(resolvedNotesPath) ? JSON.parse(fs.readFileSync(resolvedNotesPath, 'utf8')) : { notes: [] };
    } catch {
      return { notes: [] };
    }
  };
  const writeNotes = (next) => {
    fs.mkdirSync(path.dirname(resolvedNotesPath), { recursive: true });
    fs.writeFileSync(resolvedNotesPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  };

  if (req.method === 'GET') {
    sendJson(res, 200, readNotes());
    return true;
  }

  if (req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const current = readNotes();
      const entry = {
        id: `note_${Date.now()}`,
        at: new Date().toISOString(),
        view: String(payload.view || 'unknown'),
        section: String(payload.section || '').slice(0, 80),
        target: String(payload.target || ''),
        dataRef: String(payload.dataRef || '').slice(0, 140),
        snippet: String(payload.snippet || '').slice(0, 120),
        typography: payload.typography && typeof payload.typography === 'object' ? payload.typography : null,
        comment: String(payload.comment || '').trim(),
      };
      if (!entry.comment) throw new Error('comment is required');
      const next = { updatedAt: entry.at, notes: [entry, ...(current.notes || [])].slice(0, 200) };
      writeNotes(next);
      sendJson(res, 200, next);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (req.method === 'PATCH') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const id = String(payload.id || '');
      if (!id) throw new Error('id is required');
      const current = readNotes();
      const now = new Date().toISOString();
      let updated = false;
      const nextNotes = (current.notes || []).map((n) => {
        if (n.id !== id) return n;
        updated = true;
        const history = Array.isArray(n.history) ? [...n.history] : [];
        const replies = Array.isArray(n.replies) ? [...n.replies] : [];
        let comment = n.comment;
        if (typeof payload.comment === 'string' && payload.comment.trim() && payload.comment.trim() !== n.comment) {
          history.push({ at: n.editedAt || n.at, comment: n.comment });
          comment = payload.comment.trim();
        }
        if (typeof payload.reply === 'string' && payload.reply.trim()) {
          replies.push({
            id: `rep_${Date.now()}`,
            at: now,
            author: String(payload.author || 'owner'),
            text: payload.reply.trim(),
          });
        }
        return { ...n, comment, editedAt: now, history: history.slice(-30), replies: replies.slice(-50) };
      });
      if (!updated) {
        sendJson(res, 404, { error: 'Note not found' });
        return true;
      }
      const next = { updatedAt: now, notes: nextNotes };
      writeNotes(next);
      sendJson(res, 200, next);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (req.method === 'DELETE') {
    const noteId = parsedUrl.searchParams.get('id');
    const current = readNotes();
    const nextNotes = noteId ? (current.notes || []).filter((n) => n.id !== noteId) : [];
    const next = { updatedAt: new Date().toISOString(), notes: nextNotes };
    writeNotes(next);
    sendJson(res, 200, next);
    return true;
  }

  return false;
}

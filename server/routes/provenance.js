import express from 'express';
import { pool } from '../config/db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { getTaskProvenance, getEntityProvenance } from '../services/provenanceService.js';

const router = express.Router();

const OFFICE_PROVENANCE_ROLES = ['admin', 'director', 'manager', 'to_engineer', 'accountant', 'logistics', 'designer'];

router.get('/provenance/task/:taskId', authenticateToken, requireRole(...OFFICE_PROVENANCE_ROLES), async (req, res) => {
  try {
    const result = await getTaskProvenance(pool, req.params.taskId);
    if (!result) return res.status(404).json({ error: 'Заявка не найдена' });
    res.json(result);
  } catch (err) {
    console.error('Error fetching task provenance:', err);
    res.status(500).json({ error: 'Ошибка загрузки трассировки источников' });
  }
});

router.get('/provenance/:entityType/:entityId', authenticateToken, requireRole(...OFFICE_PROVENANCE_ROLES), async (req, res) => {
  try {
    const { entityType, entityId } = req.params;
    const result = await getEntityProvenance(pool, entityType, entityId);
    res.json(result);
  } catch (err) {
    console.error('Error fetching entity provenance:', err);
    res.status(500).json({ error: 'Ошибка загрузки трассировки источников' });
  }
});

export default router;

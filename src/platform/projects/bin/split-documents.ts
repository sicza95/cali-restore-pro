import type { EstimateDocument } from '../../estimates/types';
import type { ReportDraft } from '../../reports/types';
import {
  estimateRows,
  ownedEstimateRows,
  ownedReportRows,
  parseDocument,
  reportRows,
  type BinDocumentCapture,
  type BinEstimateRows,
  type BinReportRows,
} from './capture';
import { surfacesOf } from './subtree';
import type { BinRestoreSplit } from './restore-splits';

export function documentRows(
  doc: BinDocumentCapture,
  entity: BinRestoreSplit['captured'],
): BinDocumentCapture {
  const { kind, revision } = doc;
  return kind === 'estimate'
    ? {
        kind,
        revision,
        scope: 'subtree',
        rows:
          doc.scope === 'whole'
            ? estimateRows(doc.text, entity, false)
            : ownedEstimateRows(doc.rows, entity),
      }
    : {
        kind,
        revision,
        scope: 'subtree',
        rows:
          doc.scope === 'whole' ? reportRows(doc.text, entity) : ownedReportRows(doc.rows, entity),
      };
}

export function splitDocumentFilter(splits: readonly BinRestoreSplit[]) {
  const objects = new Set<string>();
  const surfaces = new Set<string>();
  for (const { captured } of splits) {
    if ('surfaces' in captured) objects.add(captured.id);
    for (const { id } of surfacesOf(captured)) surfaces.add(id);
  }
  const estimate = (rows: BinEstimateRows): BinEstimateRows => ({
    phases: rows.phases.flatMap((phase) => {
      if (!phase.treatment) return surfaces.has(phase.surface) ? [] : [phase];
      const existing = phase.treatment.contributions;
      const contributions = existing.filter(({ surface }) => !surfaces.has(surface));
      if (contributions.length === existing.length) return [phase];
      return contributions.length
        ? [{ ...phase, treatment: { ...phase.treatment, contributions } }]
        : [];
    }),
    extras: rows.extras.filter(({ object }) => !objects.has(object)),
    objects: rows.objects
      .filter(({ id }) => !objects.has(id))
      .map((row) => ({
        ...row,
        surfaces: row.surfaces.filter((id) => !surfaces.has(id)),
      })),
  });
  const report = (rows: BinReportRows): BinReportRows => ({
    surfaces: Object.fromEntries(Object.entries(rows.surfaces).filter(([id]) => !surfaces.has(id))),
    excluded: rows.excluded.filter((id) => !surfaces.has(id) && !objects.has(id)),
  });
  const text = (kind: BinDocumentCapture['kind'], value: string) => {
    if (!splits.length) return value;
    if (kind === 'estimate') {
      const doc = parseDocument<EstimateDocument>(value);
      const draft = {
        ...doc.draft,
        ...estimate(doc.draft),
        selected: doc.draft.selected.filter((id) => !objects.has(id)),
      };
      return JSON.stringify({ ...doc, draft });
    }
    const doc = parseDocument<ReportDraft>(value);
    return JSON.stringify({ ...doc, settings: { ...doc.settings, ...report(doc.settings) } });
  };
  const document = (doc: BinDocumentCapture): BinDocumentCapture => {
    if (!splits.length) return doc;
    if (doc.scope === 'whole') return { ...doc, text: text(doc.kind, doc.text) };
    return doc.kind === 'estimate'
      ? { ...doc, rows: estimate(doc.rows) }
      : { ...doc, rows: report(doc.rows) };
  };
  return { document, text, surfaces };
}

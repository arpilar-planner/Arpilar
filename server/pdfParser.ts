import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { normalizeText } from './utils.ts';

export interface GuestCandidateRow {
  id: string;
  first_name: string;
  last_name: string;
  rsvp_status: 'pending' | 'confirmed' | 'declined';
}

export interface ParsedPdfTableDraft {
  tableName: string;
  suggestedSizeType: 'medium' | 'large';
  suggestedCapacity: number;
  guests: {
    rawName: string;
    matchedGuestId: string | null;
    matchedGuestName: string | null;
    matchStatus: 'matched' | 'not_confirmed' | 'ambiguous' | 'unmatched';
    candidates: { id: string; fullName: string; rsvpStatus: 'pending' | 'confirmed' | 'declined' }[];
  }[];
}

function isTableHeaderLine(line: string): boolean {
  const clean = line.trim();
  if (!clean || clean.length > 65) return false;
  return /^(mesa\s+[a-z0-9#º°.\-]+|table\s+[a-z0-9#.\-]+|mesa\s+principal|mesa\s+novios|mesa\s+de\s+novios|cabecera|vip\s*\d*)/i.test(
    clean
  );
}

function cleanGuestCandidateLine(line: string): string {
  return line
    .replace(/^\s*(?:\d+[).\-:\s]+|[-•*▪▫]\s+)/, '')
    .replace(/\s*\(.*?\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function parseSeatingPdfBuffer(
  buffer: Buffer,
  eventGuests: GuestCandidateRow[]
): Promise<{ rawLinesCount: number; drafts: ParsedPdfTableDraft[] }> {
  const uint8 = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: uint8,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const allLines: string[] = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const textContent = await page.getTextContent();
    const items = textContent.items as Array<{
      str?: string;
      transform?: number[];
    }>;

    // Group text items by rounded Y coordinate (top-to-bottom), then sort X left-to-right
    const rowsMap = new Map<number, { x: number; str: string }[]>();
    for (const item of items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      const x = item.transform ? item.transform[4] : 0;
      const y = item.transform ? Math.round(item.transform[5] / 4) * 4 : 0;
      const arr = rowsMap.get(y) || [];
      arr.push({ x, str });
      rowsMap.set(y, arr);
    }

    const sortedYs = Array.from(rowsMap.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const lineItems = (rowsMap.get(y) || []).sort((a, b) => a.x - b.x);
      // Split far-apart columns on the same horizontal row if gap > 140pt (common in multi-column seating PDFs)
      const segments: string[] = [];
      let currentSeg = '';
      let prevX: number | null = null;
      for (const part of lineItems) {
        if (prevX !== null && part.x - prevX > 140 && currentSeg.trim()) {
          segments.push(currentSeg.trim());
          currentSeg = part.str;
        } else {
          currentSeg = currentSeg ? `${currentSeg} ${part.str}` : part.str;
        }
        prevX = part.x + part.str.length * 4;
      }
      if (currentSeg.trim()) segments.push(currentSeg.trim());

      for (const seg of segments) {
        allLines.push(seg);
      }
    }
  }

  // Group into tables
  const rawTables: { tableName: string; lines: string[] }[] = [];
  let currentTable: { tableName: string; lines: string[] } | null = null;

  for (const line of allLines) {
    if (isTableHeaderLine(line)) {
      if (currentTable) rawTables.push(currentTable);
      currentTable = { tableName: line.replace(/[:\-–]+$/, '').trim(), lines: [] };
    } else if (currentTable) {
      const cleaned = cleanGuestCandidateLine(line);
      if (
        cleaned.length >= 3 &&
        cleaned.length <= 80 &&
        !/^(total|personas|invitados|página|pagina|arpilar|fecha)/i.test(cleaned)
      ) {
        currentTable.lines.push(cleaned);
      }
    }
  }
  if (currentTable) rawTables.push(currentTable);

  // Fallback: if no "Mesa ..." headers were found, create one draft table for manual human review
  if (rawTables.length === 0 && allLines.length > 0) {
    const candidateLines = allLines
      .map(cleanGuestCandidateLine)
      .filter((l) => l.length >= 3 && l.length <= 80 && l.includes(' '));
    if (candidateLines.length > 0) {
      rawTables.push({
        tableName: 'Mesa 1 (revisión manual)',
        lines: candidateLines,
      });
    }
  }

  const normalizedGuests = eventGuests.map((g) => ({
    id: g.id,
    fullName: `${g.first_name} ${g.last_name}`.trim(),
    normFirstLast: normalizeText(`${g.first_name} ${g.last_name}`),
    normLastFirst: normalizeText(`${g.last_name} ${g.first_name}`),
    rsvpStatus: g.rsvp_status,
  }));

  const drafts: ParsedPdfTableDraft[] = rawTables.map((tbl) => {
    const count = tbl.lines.length;
    const suggestedSizeType = count > 10 ? 'large' : 'medium';
    const suggestedCapacity = count > 10 ? Math.max(12, count) : 10;

    const guests = tbl.lines.map((rawName) => {
      const normRaw = normalizeText(rawName.replace(/,/g, ' '));
      const exactMatches = normalizedGuests.filter(
        (g) => g.normFirstLast === normRaw || g.normLastFirst === normRaw
      );
      const partialMatches =
        exactMatches.length > 0
          ? exactMatches
          : normalizedGuests.filter(
              (g) =>
                normRaw.length >= 4 &&
                (g.normFirstLast.includes(normRaw) || normRaw.includes(g.normFirstLast))
            );

      const candidates = partialMatches.slice(0, 5).map((m) => ({
        id: m.id,
        fullName: m.fullName,
        rsvpStatus: m.rsvpStatus,
      }));

      if (partialMatches.length === 1) {
        const match = partialMatches[0];
        return {
          rawName,
          matchedGuestId: match.id,
          matchedGuestName: match.fullName,
          matchStatus: match.rsvpStatus === 'confirmed' ? ('matched' as const) : ('not_confirmed' as const),
          candidates,
        };
      }
      if (partialMatches.length > 1) {
        return {
          rawName,
          matchedGuestId: null,
          matchedGuestName: null,
          matchStatus: 'ambiguous' as const,
          candidates,
        };
      }
      return {
        rawName,
        matchedGuestId: null,
        matchedGuestName: null,
        matchStatus: 'unmatched' as const,
        candidates: [],
      };
    });

    return {
      tableName: tbl.tableName,
      suggestedSizeType,
      suggestedCapacity,
      guests,
    };
  });

  return { rawLinesCount: allLines.length, drafts };
}

export interface ParsedPdfGuestItem {
  lastName: string;
  firstName: string;
  familyGroup: string;
  allowedCompanions: number;
  ageGroup: 'adulto' | 'adolescente' | 'menor';
  whatsapp: string;
  email: string;
  guestSegment: 'a_comer' | 'despues_de_comer';
  duplicateWarning: string;
}

export async function parseGuestListPdfBuffer(
  buffer: Buffer,
  existingNormalizedNames: Set<string>,
  defaultSegment: 'a_comer' | 'despues_de_comer'
): Promise<ParsedPdfGuestItem[]> {
  const uint8 = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: uint8,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const rowsText: string[][] = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const textContent = await page.getTextContent();
    const items = textContent.items as Array<{ str?: string; transform?: number[] }>;

    const rowsMap = new Map<number, { x: number; str: string }[]>();
    for (const item of items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      const x = item.transform ? item.transform[4] : 0;
      const y = item.transform ? Math.round(item.transform[5] / 4) * 4 : 0;
      const arr = rowsMap.get(y) || [];
      arr.push({ x, str });
      rowsMap.set(y, arr);
    }

    const sortedYs = Array.from(rowsMap.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const lineItems = (rowsMap.get(y) || []).sort((a, b) => a.x - b.x);
      const cells: string[] = [];
      let current = '';
      let prevX: number | null = null;
      for (const part of lineItems) {
        if (prevX !== null && part.x - prevX > 18 && current.trim()) {
          cells.push(current.trim());
          current = part.str;
        } else {
          current = current ? `${current} ${part.str}` : part.str;
        }
        prevX = part.x + part.str.length * 4;
      }
      if (current.trim()) cells.push(current.trim());
      if (cells.length > 0) rowsText.push(cells);
    }
  }

  const seenInFile = new Set<string>();
  const results: ParsedPdfGuestItem[] = [];

  for (const rawCells of rowsText) {
    const fullLine = rawCells.join(' ').trim();
    if (!fullLine || fullLine.length < 3) continue;
    if (
      /^(apellido|nombre|lista|invitados|cantidad|menor|adol|whatsapp|mail|email|total|p[áa]gina|arpilar)/i.test(
        normalizeText(rawCells[0] || fullLine)
      ) &&
      /(nombre|cantidad|whatsapp|mail|email|menor)/i.test(normalizeText(fullLine))
    ) {
      continue;
    }

    let email = '';
    let whatsapp = '';
    let allowedCompanions = 0;
    let ageGroup: 'adulto' | 'adolescente' | 'menor' = 'adulto';
    const nameTokens: string[] = [];

    for (const cell of rawCells) {
      const cTrim = cell.trim();
      if (!cTrim) continue;
      const emailMatch = cTrim.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (emailMatch) {
        email = emailMatch[0];
        continue;
      }
      const phoneClean = cTrim.replace(/[^\d+]/g, '');
      if (phoneClean.replace(/\D/g, '').length >= 8 && /^[+\d\s().-]+$/.test(cTrim)) {
        whatsapp = cTrim;
        continue;
      }
      const compMatch = cTrim.match(/^(?:[+x]\s*)(\d+)$/i);
      if (compMatch) {
        const val = parseInt(compMatch[1], 10);
        // Handle "+1" (1 companion) or "x2" (meaning 1 companion if total=2, or explicit +1)
        allowedCompanions = cTrim.toLowerCase().startsWith('x') ? Math.max(0, val - 1) : Math.min(20, val);
        continue;
      }
      if (/^menor$/i.test(normalizeText(cTrim))) {
        ageGroup = 'menor';
        continue;
      }
      if (/^adol(?:escente)?$/i.test(normalizeText(cTrim))) {
        ageGroup = 'adolescente';
        continue;
      }
      nameTokens.push(cTrim);
    }

    const cleanedTokens = nameTokens
      .map((t) =>
        t
          .replace(/^\s*(?:\d+[).\-:\s]+|[-•*▪▫]\s+)/, '')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter((t) => t.length > 0 && !/^(si|sí|no|pendiente|enviada|confirmado)$/i.test(normalizeText(t)));

    if (cleanedTokens.length === 0) continue;

    let lastName = '';
    let firstName = '';
    if (cleanedTokens.length >= 2) {
      lastName = cleanedTokens[0].replace(/,$/, '').trim();
      firstName = cleanedTokens[1].trim();
    } else if (cleanedTokens[0].includes(',')) {
      const [ln, ...fnParts] = cleanedTokens[0].split(',');
      lastName = ln.trim();
      firstName = fnParts.join(' ').trim();
    } else {
      const words = cleanedTokens[0].split(/\s+/).filter(Boolean);
      if (words.length < 2) continue;
      if (words.length === 2) {
        firstName = words[0];
        lastName = words[1];
      } else {
        lastName = words.slice(-1)[0];
        firstName = words.slice(0, -1).join(' ');
      }
    }

    if (!lastName || !firstName) continue;
    const norm = normalizeText(`${lastName} ${firstName}`);
    let duplicateWarning = '';
    if (existingNormalizedNames.has(norm)) {
      duplicateWarning = 'Ya existe en el evento';
    } else if (seenInFile.has(norm)) {
      duplicateWarning = 'Repetido en el PDF';
    }
    seenInFile.add(norm);

    results.push({
      lastName: lastName.slice(0, 150),
      firstName: firstName.slice(0, 150),
      familyGroup: '',
      allowedCompanions,
      ageGroup,
      whatsapp,
      email,
      guestSegment: defaultSegment,
      duplicateWarning,
    });
  }

  return results;
}


'use strict';

/**
 * Owners: Ganugula Ayyappa & Gampa Sai Pratheek
 * Lightweight RFC-4180 CSV line parser and field escaper for streaming pipelines.
 */
function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];

    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV row: unclosed quote');
  }

  fields.push(current.trim());
  return fields;
}

function escapeCsvField(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvRow(values) {
  return `${values.map(escapeCsvField).join(',')}\n`;
}

module.exports = { parseCsvLine, escapeCsvField, toCsvRow };

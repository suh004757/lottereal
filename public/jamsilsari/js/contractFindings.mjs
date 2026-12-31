// One finding is one row: where it is, what is written, and what to do about it.
const names = {written:'적힌 내용',suggest:'추천',ask:'물어볼 말',law:'근거'};

export function findingRow(finding) {
  const row = document.createElement('li');
  const place = document.createElement('strong');
  place.textContent = finding.where;
  const parts = document.createElement('dl');
  for (const [key,name] of Object.entries(names)) {
    if (!finding[key]) continue;
    const box = document.createElement('div');
    const term = document.createElement('dt'), detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = finding[key];
    box.append(term,detail);
    parts.append(box);
  }
  row.append(place,parts);
  return row;
}

export function findingsText(title, findings) {
  return [title,...findings.map(finding => [finding.where,
    ...Object.entries(names).filter(([key]) => finding[key]).map(([key,name]) => `${name}: ${finding[key]}`)].join('\n'))].join('\n\n');
}

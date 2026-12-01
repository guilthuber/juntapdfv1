export function parseSequence(text, count) {
  if (!text.trim()) return [];
  const selected = new Set();
  for (const item of text.replace(/[–—]/g, '-').split(',')) {
    const range = item.match(/^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/);
    if (!range) throw new Error('Use números ou intervalos separados por vírgulas.');
    const start = Number(range[1]);
    const end = Number(range[2] ?? range[1]);
    if (start < 1 || end < 1 || start > count || end > count) {
      throw new Error(`Use páginas de 1 a ${count}.`);
    }
    const step = start <= end ? 1 : -1;
    for (let page = start; page !== end + step; page += step) {
      if (selected.has(page)) throw new Error(`A página ${page} aparece mais de uma vez.`);
      selected.add(page);
    }
  }
  return [...selected];
}

export function formatSequence(pages) {
  const groups = [];
  for (let index = 0; index < pages.length; index++) {
    const start = pages[index];
    while (pages[index + 1] === pages[index] + 1) index++;
    groups.push(start === pages[index] ? String(start) : `${start}-${pages[index]}`);
  }
  return groups.join(', ');
}

export function selectedPages(source) {
  return source.all ? Array.from({ length: source.count }, (_, index) => index + 1) : source.chosen;
}

export function toggleInOrder(source, page) {
  const pages = selectedPages(source).slice();
  const current = pages.indexOf(page);
  if (current !== -1) {
    source.removed.set(page, { before: pages[current - 1], after: pages[current + 1], current });
    pages.splice(current, 1);
  } else {
    const previous = source.removed.get(page);
    let position = pages.length;
    if (previous) {
      if (pages.includes(previous.after)) position = pages.indexOf(previous.after);
      else if (pages.includes(previous.before)) position = pages.indexOf(previous.before) + 1;
      else position = previous.current;
    } else if (pages.every((item, index) => index === 0 || item > pages[index - 1])) {
      const laterPage = pages.findIndex((item) => item > page);
      if (laterPage !== -1) position = laterPage;
    }
    pages.splice(position, 0, page);
    source.removed.delete(page);
  }
  return pages;
}

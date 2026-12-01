import '@fontsource-variable/inter/wght.css';
import './styles.css';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { formatSequence, parseSequence, selectedPages, toggleInOrder } from './pdf-order.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const state = {
  files: [], fileId: null, sourcePage: 1, finalPage: 1, mode: 'source', zoom: 1,
  revision: 0, final: null, importing: false, downloading: false, downloaded: false,
};

let nextId = 1;
let pdfJs;
let renderTimer;
let renderTicket = 0;
let currentRender;
let dragDepth = 0;

const selectedSource = () => state.files.find((source) => source.id === state.fileId);
const totalPages = () => state.files.reduce((total, source) => total + (source.all ? source.count : source.chosen.length), 0);
const canMerge = () => totalPages() > 0 && !state.files.some((source) => !source.all && source.error);
const plural = (total, singular, multiple) => `${total} ${total === 1 ? singular : multiple}`;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function showNotice(message) {
  ui.notice.textContent = message;
  ui.notice.hidden = !message;
}

function press(button, active) {
  button.setAttribute('aria-pressed', String(active));
}

function askPassword(name, wrong) {
  const dialog = ui['password-dialog'];
  ui['password-label'].textContent = wrong ? `Senha incorreta para “${name}”. Tente novamente.` : `Informe a senha de “${name}”.`;
  ui.password.value = '';
  dialog.returnValue = '';
  dialog.showModal();
  ui.password.focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      const value = dialog.returnValue === 'unlock' ? ui.password.value : null;
      ui.password.value = '';
      resolve(value);
    }, { once: true });
  });
}

async function loadPdf(data, onPassword) {
  pdfJs ??= import('pdfjs-dist').then((library) => {
    library.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    return library;
  });
  const library = await pdfJs;
  const task = library.getDocument({
    data, isEvalSupported: false, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
  });
  if (onPassword) task.onPassword = onPassword(task);
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy().catch(() => {});
    throw error;
  }
}

async function addFiles(list) {
  if (state.importing) return;
  const files = [...list];
  if (!files.length) return;
  state.importing = true;
  showNotice('');
  renderSummary();
  const errors = [];
  let added = false;
  for (const file of files) {
    let password = '';
    let canceled = false;
    try {
      const pdf = await loadPdf(new Uint8Array(await file.arrayBuffer()), (task) => async (unlock, reason) => {
        const value = await askPassword(file.name, reason === 2);
        if (value === null) {
          canceled = true;
          // Resolve the password wait before destroying the worker's document.
          unlock(new Error('Abertura cancelada.'));
        } else {
          password = value;
          unlock(value);
        }
      });
      if (pdf.numPages < 1) {
        void pdf.destroy();
        throw new Error('Arquivo sem páginas.');
      }
      const source = {
        id: nextId++, file, pdf, password, count: pdf.numPages, all: true,
        sequence: null, chosen: [], error: '', removed: new Map(),
      };
      state.files.push(source);
      state.fileId ??= source.id;
      added = true;
    } catch {
      if (!canceled) errors.push(`Não foi possível abrir “${file.name}” como PDF.`);
    }
  }
  state.importing = false;
  if (added) compositionChanged();
  else renderSummary();
  showNotice(errors.join('\n'));
}

function renderFiles() {
  const index = state.files.findIndex((source) => source.id === state.fileId);
  ui['file-editor'].hidden = !state.files.length;
  ui['file-count'].hidden = !state.files.length;
  ui['file-count'].textContent = String(state.files.length);
  const rows = document.createDocumentFragment();
  state.files.forEach((source, position) => {
    const row = node('li');
    const button = node('button', 'file-row');
    button.type = 'button';
    button.dataset.fileId = source.id;
    button.title = source.file.name;
    press(button, position === index);
    const details = node('span');
    details.append(node('span', 'row-name', source.file.name), node('span', 'row-meta',
      `${source.all ? source.count : source.chosen.length} de ${plural(source.count, 'página', 'páginas')}`));
    button.append(node('span', 'file-index', position + 1), details);
    row.append(button);
    rows.append(row);
  });
  ui['file-list'].replaceChildren(rows);
  ui['file-up'].disabled = index < 1;
  ui['file-down'].disabled = index < 0 || index >= state.files.length - 1;
  ui['file-remove'].disabled = index === -1;
}

function renderPages() {
  const source = selectedSource();
  ui['pages-empty'].hidden = Boolean(source);
  ui['pages-editor'].hidden = !source;
  if (!source) {
    ui['page-list'].replaceChildren();
    return;
  }
  ui['source-name'].textContent = source.file.name;
  ui['source-name'].title = source.file.name;
  ui['source-count'].textContent = plural(source.count, 'página', 'páginas');
  press(ui['all-pages'], source.all);
  press(ui['custom-pages'], !source.all);
  ui['sequence-control'].hidden = source.all;
  if (ui.sequence.value !== (source.sequence ?? '')) ui.sequence.value = source.sequence ?? '';
  ui.sequence.setAttribute('aria-invalid', String(Boolean(source.error)));
  ui['sequence-note'].classList.toggle('error', Boolean(source.error));
  ui['sequence-note'].textContent = source.error || (!source.chosen.length ? 'Este arquivo ficará fora do PDF reunido.' : 'Ex.: 5, 1-3 ou 4-2');
  const pages = selectedPages(source);
  const positions = new Map(pages.map((page, position) => [page, position + 1]));
  const ordered = pages.concat(Array.from({ length: source.count }, (_, index) => index + 1).filter((page) => !positions.has(page)));
  const current = positions.get(state.sourcePage);
  ui['page-up'].disabled = !current || current === 1;
  ui['page-down'].disabled = !current || current === pages.length;
  ui['page-clear'].disabled = !source.sequence?.length;

  const rows = document.createDocumentFragment();
  for (const page of ordered) {
    const row = node('li', 'page-row');
    const position = positions.get(page);
    row.dataset.selected = String(page === state.sourcePage);
    row.dataset.excluded = String(!position);
    const checkbox = node('input', 'include-page');
    checkbox.type = 'checkbox';
    checkbox.dataset.togglePage = page;
    checkbox.checked = Boolean(position);
    checkbox.disabled = !source.all && Boolean(source.error);
    checkbox.setAttribute('aria-label', `Incluir página ${page}`);
    const button = node('button', 'open-page', `Página ${page}`);
    button.type = 'button';
    button.dataset.openPage = page;
    press(button, page === state.sourcePage);
    row.append(checkbox, button, node('span', 'page-order', position ?? '—'));
    rows.append(row);
  }
  ui['page-list'].replaceChildren(rows);
}

function currentOrigins() {
  return state.files.flatMap((source) => selectedPages(source).map((page) => ({ source, page })));
}

function renderPreviewControls() {
  const source = selectedSource();
  const final = state.mode === 'final';
  const valid = canMerge();
  const total = final ? (valid ? totalPages() : 0) : (source?.count ?? 0);
  const number = final ? state.finalPage : state.sourcePage;
  press(ui['preview-source'], !final);
  press(ui['preview-final'], final);
  ui['preview-final'].setAttribute('aria-disabled', String(!valid));
  ui['preview-detail'].hidden = total === 0;
  ui['preview-toggle'].hidden = final;
  ui['final-select'].hidden = !final;
  ui['page-counter'].textContent = total ? `${number} de ${total}` : '—';
  ui.previous.disabled = !total || number <= 1;
  ui.next.disabled = !total || number >= total;
  ui['zoom-in'].disabled = !total || state.zoom >= 3;
  ui['zoom-out'].disabled = !total || state.zoom <= .6;
  ui['zoom-fit'].disabled = !total || state.zoom === 1;
  if (!total) return;

  if (final) {
    const origins = currentOrigins();
    const active = origins[number - 1];
    ui['preview-file'].textContent = active.source.file.name;
    ui['preview-file'].title = active.source.file.name;
    ui['preview-state'].textContent = `Página ${active.page} no arquivo original`;
    ui['preview-state'].classList.remove('included');
    if (ui['final-select'].dataset.revision !== String(state.revision)) {
      const options = document.createDocumentFragment();
      for (const [index, { source: from, page }] of origins.entries()) {
        options.append(new Option(`${index + 1} · ${from.file.name} · pág. ${page}`, index + 1));
      }
      ui['final-select'].replaceChildren(options);
      ui['final-select'].dataset.revision = state.revision;
    }
    ui['final-select'].value = number;
  } else {
    const position = selectedPages(source).indexOf(number);
    const invalid = !source.all && Boolean(source.error);
    const preceding = state.files.slice(0, state.files.indexOf(source));
    const offset = preceding.reduce((sum, item) => sum + (item.all ? item.count : item.chosen.length), 0);
    const finalPosition = preceding.some((item) => !item.all && item.error) ? null : offset + position + 1;
    ui['preview-file'].textContent = source.file.name;
    ui['preview-file'].title = source.file.name;
    ui['preview-state'].classList.toggle('included', !invalid && position >= 0);
    ui['preview-state'].textContent = invalid ? 'Corrija a sequência para editar a seleção.' : position === -1 ? 'Fora do PDF reunido' :
      finalPosition === null ? 'Incluída no PDF reunido' : `Incluída · página ${finalPosition} no PDF reunido`;
    ui['preview-toggle'].textContent = position === -1 ? 'Reincluir página' : 'Remover página';
    ui['preview-toggle'].disabled = invalid;
  }
}

function renderSummary() {
  const count = totalPages();
  ui.summary.textContent = `${plural(state.files.length, 'arquivo', 'arquivos')} · ${plural(count, 'página', 'páginas')} no PDF final`;
  ui['add-files'].disabled = state.importing;
  ui['add-files'].textContent = state.importing ? 'Lendo PDFs…' : 'Adicionar PDFs';
  ui.download.disabled = state.importing || state.downloading || !canMerge();
  ui.download.textContent = state.downloading ? 'Gerando PDF…' : 'Baixar PDF reunido';
  ui['export-note'].textContent = state.importing ? 'Abrindo arquivos no navegador.' :
    state.downloading ? 'Preparando o arquivo para baixar.' : state.downloaded ? 'PDF reunido pronto para baixar novamente.' :
    !state.files.length ? 'Adicione PDFs para começar.' : !count ? 'Inclua pelo menos uma página.' :
    !canMerge() ? 'Revise a sequência de páginas.' : 'O PDF será baixado neste dispositivo.';
}

function updateInterface() {
  renderFiles();
  renderPages();
  renderPreviewControls();
  renderSummary();
}

function cancelFinal() {
  const previous = state.final;
  state.final = null;
  if (previous) {
    previous.cancel();
    if (previous.doc) void previous.doc.destroy().catch(() => {});
  }
}

function compositionChanged() {
  state.revision++;
  state.downloaded = false;
  state.finalPage = Math.min(state.finalPage, Math.max(1, totalPages()));
  cancelFinal();
  updateInterface();
  if (state.mode === 'final' || !state.files.length) queuePreview(true);
  else if (!ui['paper-track'].hidden) scheduleResize();
  else queuePreview(false);
}

function changeFile(id) {
  if (id === state.fileId) return;
  state.fileId = id;
  state.sourcePage = selectedPages(selectedSource())[0] ?? 1;
  state.mode = 'source';
  state.zoom = 1;
  updateInterface();
  queuePreview(true);
}

function moveFile(offset) {
  const index = state.files.findIndex((source) => source.id === state.fileId);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= state.files.length) return;
  [state.files[index], state.files[target]] = [state.files[target], state.files[index]];
  compositionChanged();
}

function removeFile() {
  const index = state.files.findIndex((source) => source.id === state.fileId);
  if (index === -1) return;
  const [removed] = state.files.splice(index, 1);
  state.fileId = state.files[Math.min(index, state.files.length - 1)]?.id ?? null;
  state.sourcePage = state.fileId === null ? 1 : selectedPages(selectedSource())[0] ?? 1;
  compositionChanged();
  if (state.mode === 'source') queuePreview(true);
  void removed.pdf.destroy().catch(() => {});
}

function setSequence(text) {
  const source = selectedSource();
  if (!source) return;
  source.sequence = text;
  try {
    source.chosen = parseSequence(text, source.count);
    source.error = '';
    for (const page of source.chosen) source.removed.delete(page);
  } catch (error) {
    source.chosen = [];
    source.error = error.message;
  }
  compositionChanged();
}

function changeMode(all) {
  const source = selectedSource();
  if (!source || source.all === all) return;
  source.all = all;
  if (all || source.sequence !== null) compositionChanged();
  else setSequence(source.count === 1 ? '1' : `1-${source.count}`);
}

function togglePage(page) {
  const source = selectedSource();
  if (!source || (!source.all && source.error)) return;
  const pages = toggleInOrder(source, page);
  source.all = false;
  state.sourcePage = page;
  setSequence(formatSequence(pages));
}

function movePage(offset) {
  const source = selectedSource();
  if (!source || source.all) return;
  const pages = [...source.chosen];
  const index = pages.indexOf(state.sourcePage);
  const target = index + offset;
  if (index === -1 || target < 0 || target >= pages.length) return;
  [pages[index], pages[target]] = [pages[target], pages[index]];
  setSequence(formatSequence(pages));
  ui['page-list'].querySelector(`[data-open-page="${state.sourcePage}"]`)?.scrollIntoView({ block: 'nearest' });
}

function setPreviewMode(mode) {
  if (state.mode === mode || (mode === 'final' && !canMerge())) return;
  state.mode = mode;
  state.zoom = 1;
  renderPreviewControls();
  queuePreview(true);
}

function openPage(page, focus = false) {
  state.sourcePage = page;
  state.mode = 'source';
  renderPages();
  renderPreviewControls();
  const row = ui['page-list'].querySelector(`[data-open-page="${page}"]`);
  if (focus) row?.focus({ preventScroll: true });
  queuePreview(true);
  if (focus && window.matchMedia('(max-width: 600px)').matches) {
    document.querySelector('.preview-panel').scrollIntoView({ block: 'start' });
  }
}

function selectFinal(page) {
  state.finalPage = page;
  renderPreviewControls();
  queuePreview(true);
}

function movePreview(offset) {
  if (state.mode === 'final') selectFinal(state.finalPage + offset);
  else {
    openPage(state.sourcePage + offset);
    ui['page-list'].querySelector(`[data-open-page="${state.sourcePage}"]`)?.scrollIntoView({ block: 'nearest' });
  }
}

function setZoom(zoom) {
  state.zoom = Math.max(.6, Math.min(3, zoom));
  renderPreviewControls();
  queuePreview(false);
}

function prepareFinal() {
  if (state.final) return state.final;
  const revision = state.revision;
  const parts = state.files.map((source) => ({ file: source.file, password: source.password, pages: selectedPages(source) }))
    .filter(({ pages }) => pages.length);
  const worker = new Worker(new URL('./merge-worker.js', import.meta.url), { type: 'module' });
  let cancel;
  const promise = new Promise((resolve, reject) => {
    cancel = () => { worker.terminate(); reject(new DOMException('Composição alterada.', 'AbortError')); };
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.bytes);
    };
    worker.onerror = () => { worker.terminate(); reject(new Error('O navegador não conseguiu gerar o PDF.')); };
    worker.postMessage(parts);
  });
  const entry = { revision, promise, cancel, doc: null, opening: null };
  state.final = entry;
  promise.catch(() => { if (state.final === entry) state.final = null; });
  return entry;
}

async function finalDocument() {
  const entry = prepareFinal();
  entry.opening ??= entry.promise.then(async (bytes) => {
    const doc = await loadPdf(bytes.slice());
    if (state.final !== entry) {
      void doc.destroy().catch(() => {});
      throw new DOMException('Composição alterada.', 'AbortError');
    }
    entry.doc = doc;
    return doc;
  }).catch((error) => { entry.opening = null; throw error; });
  return entry.opening;
}

function previewMessage(title, text = '', illustrate = false) {
  ui['paper-track'].hidden = true;
  ui['preview-message'].hidden = false;
  ui['preview-illustration'].hidden = !illustrate;
  ui['preview-message-title'].textContent = title;
  ui['preview-message-text'].textContent = text;
}

function queuePreview(clear) {
  clearTimeout(renderTimer);
  const ticket = ++renderTicket;
  if (currentRender) currentRender.cancel();
  if (clear) {
    if (!state.files.length) previewMessage('Sua prévia aparece aqui', 'Adicione PDFs para visualizar as páginas.', true);
    else if (state.mode === 'final' && !canMerge()) previewMessage('Prévia indisponível', 'Confira a seleção de páginas antes de gerar o PDF.');
    else previewMessage(state.mode === 'final' ? 'Preparando a prévia…' : 'Carregando página…');
    ui['preview-stage'].scrollTo(0, 0);
  }
  if (!state.files.length || (state.mode === 'final' && !canMerge())) return;
  renderTimer = setTimeout(() => renderPreview(ticket), state.mode === 'final' && clear ? 230 : 55);
}

function scheduleResize() {
  if (!ui['paper-track'].hidden) queuePreview(false);
}

async function renderPreview(ticket) {
  try {
    const final = state.mode === 'final';
    const number = final ? state.finalPage : state.sourcePage;
    const doc = final ? await finalDocument() : selectedSource().pdf;
    if (ticket !== renderTicket) return;
    const page = await doc.getPage(number);
    if (ticket !== renderTicket) return;
    const base = page.getViewport({ scale: 1 });
    const stage = ui['preview-stage'];
    const fit = Math.min((stage.clientWidth - 32) / base.width, (stage.clientHeight - 32) / base.height);
    const viewport = page.getViewport({ scale: Math.max(.02, fit * state.zoom) });
    const quality = Math.min(window.devicePixelRatio || 1, 2, 3800 / Math.max(viewport.width, viewport.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width * quality));
    canvas.height = Math.max(1, Math.floor(viewport.height * quality));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    canvas.setAttribute('aria-label', `Imagem da página ${number} do PDF`);
    const task = page.render({ canvas, viewport, transform: [quality, 0, 0, quality, 0, 0] });
    currentRender = task;
    try {
      await task.promise;
    } finally {
      if (currentRender === task) currentRender = null;
    }
    if (ticket !== renderTicket) return;
    ui['paper-track'].replaceChildren(canvas);
    ui['paper-track'].hidden = false;
    ui['preview-message'].hidden = true;
  } catch (error) {
    if (ticket === renderTicket && !['AbortError', 'RenderingCancelledException'].includes(error.name)) {
      previewMessage('Não foi possível exibir a prévia.', error.message);
    }
  }
}

async function downloadFinal() {
  if (state.downloading || !canMerge()) return;
  state.downloading = true;
  showNotice('');
  renderSummary();
  const revision = state.revision;
  try {
    const bytes = await prepareFinal().promise;
    if (state.revision !== revision) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const link = node('a');
    link.href = url;
    link.download = 'PDF reunido.pdf';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    state.downloaded = true;
  } catch (error) {
    if (error.name !== 'AbortError') showNotice(error.message);
  } finally {
    state.downloading = false;
    renderSummary();
  }
}

ui['cancel-password'].addEventListener('click', () => ui['password-dialog'].close('cancel'));
ui['add-files'].addEventListener('click', () => ui.picker.click());
ui.picker.addEventListener('change', () => { void addFiles(ui.picker.files); ui.picker.value = ''; });
ui['drop-zone'].addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth++;
  ui['drop-zone'].dataset.drag = 'true';
});
ui['drop-zone'].addEventListener('dragover', (event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; });
ui['drop-zone'].addEventListener('dragleave', (event) => {
  event.preventDefault();
  if (--dragDepth <= 0) delete ui['drop-zone'].dataset.drag;
});
ui['drop-zone'].addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  delete ui['drop-zone'].dataset.drag;
  void addFiles(event.dataTransfer.files);
});
ui['file-list'].addEventListener('click', (event) => {
  const button = event.target.closest('[data-file-id]');
  if (button) {
    changeFile(Number(button.dataset.fileId));
    ui['file-list'].querySelector(`[data-file-id="${state.fileId}"]`)?.focus({ preventScroll: true });
  }
});
ui['page-list'].addEventListener('click', (event) => {
  if (event.target.dataset.openPage) openPage(Number(event.target.dataset.openPage), true);
});
ui['page-list'].addEventListener('change', (event) => {
  if (!event.target.dataset.togglePage) return;
  const page = Number(event.target.dataset.togglePage);
  togglePage(page);
  ui['page-list'].querySelector(`[data-toggle-page="${page}"]`)?.focus({ preventScroll: true });
  if (state.mode === 'source') queuePreview(true);
});
ui['file-up'].addEventListener('click', () => moveFile(-1));
ui['file-down'].addEventListener('click', () => moveFile(1));
ui['file-remove'].addEventListener('click', removeFile);
ui['all-pages'].addEventListener('click', () => changeMode(true));
ui['custom-pages'].addEventListener('click', () => changeMode(false));
ui.sequence.addEventListener('input', () => setSequence(ui.sequence.value));
ui['page-up'].addEventListener('click', () => movePage(-1));
ui['page-down'].addEventListener('click', () => movePage(1));
ui['page-clear'].addEventListener('click', () => setSequence(''));
ui['preview-source'].addEventListener('click', () => setPreviewMode('source'));
ui['preview-final'].addEventListener('click', () => setPreviewMode('final'));
ui['preview-toggle'].addEventListener('click', () => togglePage(state.sourcePage));
ui['final-select'].addEventListener('change', () => selectFinal(Number(ui['final-select'].value)));
ui.previous.addEventListener('click', () => movePreview(-1));
ui.next.addEventListener('click', () => movePreview(1));
ui['zoom-in'].addEventListener('click', () => setZoom(state.zoom * 1.35));
ui['zoom-out'].addEventListener('click', () => setZoom(state.zoom / 1.35));
ui['zoom-fit'].addEventListener('click', () => setZoom(1));
ui.download.addEventListener('click', downloadFinal);
new ResizeObserver(scheduleResize).observe(ui['preview-stage']);
updateInterface();

import { PDFDocument } from '@cantoo/pdf-lib';

export async function mergeDocuments(parts) {
  const output = await PDFDocument.create();
  for (const part of parts) {
    try {
      const source = await PDFDocument.load(await part.file.arrayBuffer(), { password: part.password });
      const indexes = part.pages.map((page) => page - 1);
      for (const page of await output.copyPages(source, indexes)) output.addPage(page);
    } catch (cause) {
      throw new Error(`Não foi possível copiar as páginas de “${part.file.name}”.`, { cause });
    }
  }
  output.setTitle('PDF reunido');
  return output.save();
}

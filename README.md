# Junta PDF

Aplicação web estática para ordenar arquivos, escolher e reordenar páginas, ver a prévia e baixar um único PDF. Toda a leitura e edição de documentos acontece no navegador.

## Desenvolvimento

Use Node.js 22 e execute `npm ci` seguido de `npm run dev`. O comando `npm run build` gera a versão estática em `dist/`.

## Vercel

Importe este projeto como Vite ou use `npx vercel link --project juntapdfv1` e `npx vercel deploy --prod`. A configuração em `vercel.json` publica a pasta `dist/`, gerada pelo build.

O navegador carrega o código e os recursos da prévia da própria origem do site. A exportação gera um arquivo local, e a prévia final renderiza os mesmos dados usados no download.

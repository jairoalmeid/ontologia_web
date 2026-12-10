# Explorador da Ontologia da Vulnerabilidade

Explorador estático da ontologia sobre vulnerabilidade no contexto do risco de desastres (*corpus* IJDRR, filtro de classificação `> 0,50`), pronto para hospedagem compartilhada da Hostinger na raiz do domínio ou na subpasta `public_html/ontologia/`.

Todos os arquivos de produção ficam em `dist/` (e empacotados em `site-ontologia-hostinger.zip`), sem backend, banco de dados, CDN externa, *service worker* ou armazenamento offline dos dados.

## Como publicar na Hostinger

1. Gere os artefatos de produção (se ainda não estiverem atualizados):
   ```bash
   npm install
   npm run build
   npm run package
   ```
2. Envie o conteúdo de `dist/` (ou faça upload e extração de `site-ontologia-hostinger.zip`, que já traz `index.html` diretamente na raiz) para a pasta de destino na Hostinger (`public_html/` para a raiz do domínio ou `public_html/ontologia/` para subpasta).
   - **Atenção:** ao extrair ou atualizar arquivos em uma pasta protegida, **preserve o `.htaccess` criado pela Hostinger** (o projeto não gera `.htaccess` nem `.htpasswd`).

## Como atualizar os dados (nova versão do OWL)

1. Substitua o arquivo OWL em `dados-fonte/Vulnerabilidade_IJDRR.owl` (ou `Vulnerabilidade_IJDRR.owl` na raiz do projeto; também é possível indicar outro caminho com `OWL_SOURCE=<caminho>`).
2. Execute novamente o build e gere o novo ZIP:
   ```bash
   npm run build
   npm run package
   npm test
   ```
   O conversor recalcula automaticamente os índices, as partes JSON, o manifesto (totais, data e SHA-256) e a cópia do OWL em `dist/downloads/`, funcionando com outros totais em futuras versões da ontologia.
3. Envie os arquivos atualizados de `dist/` (ou do novo `site-ontologia-hostinger.zip`) para a Hostinger, preservando o `.htaccess` existente.

## Pré-visualização local

```bash
npm run preview                        # simula raiz: http://127.0.0.1:4173/
BASE_PATH=/ontologia npm run preview   # simula subpasta: http://127.0.0.1:4173/ontologia/
```

## Acesso restrito à banca

Para restringir o acesso aos membros da banca de doutorado, a autenticação é feita exclusivamente no servidor, pelo recurso **“Diretórios protegidos por senha”** do hPanel da Hostinger, com o usuário compartilhado `banca` (cuja senha deve ser cadastrada diretamente no hPanel).

Não há formulário de login em JavaScript, gravação de credenciais em `localStorage`, *service worker*, cache offline de JSON/OWL nem arquivo `.htpasswd`, senha ou hash no repositório ou em `dist/`. O próprio navegador exibe a janela nativa de autenticação da Hostinger e envia a credencial apenas para requisições da mesma origem (`credentials: "same-origin"`, `cache: "no-store"`).

### Ordem de publicação na Hostinger

1. **a)** Criar a pasta `public_html/ontologia/` na Hostinger.
2. **b)** Ativar a proteção dessa pasta no hPanel (**Diretórios protegidos por senha**) e cadastrar o usuário `banca` com a senha definida diretamente no painel.
3. **c)** Verificar a proteção por **HTTPS** colocando temporariamente um arquivo de teste inofensivo (ex.: `teste.txt`) dentro de `public_html/ontologia/` e confirmando que o servidor exige autenticação antes de entregá-lo.
4. **d)** Somente depois de confirmar que a proteção está ativa, remover o arquivo de teste e enviar os arquivos reais da pesquisa (`dist/` ou extração de `site-ontologia-hostinger.zip`) para `public_html/ontologia/`.

### Testes após a publicação

- Em uma janela anônima, abrir `https://<seu-dominio>/ontologia/` e confirmar que o navegador pede usuário e senha.
- Cancelar a autenticação e confirmar que o conteúdo não é exibido.
- Sem autenticação, testar também os endereços diretos de um JSON (ex.: `/ontologia/dados/manifesto.json` e `/ontologia/dados/indice-busca.json`) e do OWL (`/ontologia/downloads/Vulnerabilidade_IJDRR.owl`); ambos devem responder **HTTP 401**.
- Autenticar com a credencial da banca (`banca`) e verificar a busca, o grafo e a abertura de um conceito.
- Confirmar que as outras páginas do domínio continuam acessíveis normalmente, caso estejam fora de `/ontologia/`.

### Observação para empacotamento e atualizações futuras

- A extração do `site-ontologia-hostinger.zip` e as atualizações do site em `public_html/ontologia/` **devem preservar o `.htaccess` criado pela Hostinger** na pasta protegida.
- O build (`npm run build`) e o empacotamento (`npm run package`) **não incluem `.htaccess` nem `.htpasswd`** em `dist/` nem no ZIP, evitando sobrescrever a proteção configurada no servidor.

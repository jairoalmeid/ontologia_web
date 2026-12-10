# Explorador da Ontologia da Vulnerabilidade

Explorador estático da ontologia sobre vulnerabilidade no contexto do risco de desastres (*corpus* IJDRR, filtro de classificação `> 0,50`), pronto para hospedagem compartilhada da Hostinger na raiz do domínio ou na subpasta `public_html/ontologia/`.

Todos os arquivos de produção ficam em `dist/` (e empacotados em `site-ontologia-hostinger.zip`), sem backend, banco de dados, CDN externa, *service worker* ou armazenamento offline dos dados.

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

## Pré-visualização local

```bash
npm run preview                        # simula raiz: http://127.0.0.1:4173/
BASE_PATH=/ontologia npm run preview   # simula subpasta: http://127.0.0.1:4173/ontologia/
```

## Transparência e Uso de IA
Este projeto foi desenvolvido combinando programação tradicional e auxílio de ferramentas de Inteligência Artificial:

Desenvolvimento de Código: Utilizado o auxílio de IA (Antigravity Vibe Code) para suporte no desenvolvimento de trechos de código e estruturação de partes do sistema. Todo o código gerado por IA passou por criteriosa análise, revisão, refatoração e validação técnica manual do desenvolvedor.

## Autor e Créditos
Desenvolvido por Jairo Almeida — github.com/jairoalmeid
import { el } from "../utils.js";

const GLOSSARY_ITEMS = [
  [
    "Observação agregada",
    "Um registro do corpus em que um termo recebeu grupo, natureza e ameaça. Não é um município nem um evento.",
  ],
  [
    "Ocorrência",
    "Vezes em que o termo ou uma variante apareceu dentro daquela observação.",
  ],
  [
    "Documento",
    "Artigos distintos dentro daquela observação. A soma entre observações não existe, porque a exportação não traz identificador para unir os artigos.",
  ],
  [
    "Grupo original",
    "Como o termo foi extraído: Causa ou fator, Tipo ou Dimensão.",
  ],
  [
    "Natureza atribuída",
    "A classificação daquela observação. O mesmo termo pode ter naturezas diferentes em registros diferentes, e nenhuma é eleita como verdade única.",
  ],
  [
    "Ameaça de referência",
    "O perigo ao qual o registro está ligado, como inundação, seca ou terremoto.",
  ],
  [
    "Subtipo",
    "Uma forma mais específica da ameaça, como inundação pluvial.",
  ],
  [
    "IJDRR",
    "International Journal of Disaster Risk Reduction, o corpus de artigos desta versão.",
  ],
];

/**
 * Closed-by-default glossary disclosure ("Como ler estes números")
 * reused above search filters and at the top of the term sheet.
 */
export function createGlossaryDisclosure() {
  return el(
    "details",
    { className: "glossary-disclosure" },
    el("summary", { className: "glossary-summary" }, "Como ler estes números"),
    el(
      "ul",
      { className: "glossary-list", "aria-label": "Como ler estes números" },
      ...GLOSSARY_ITEMS.map(([term, description]) =>
        el(
          "li",
          { className: "glossary-item" },
          el("strong", null, term),
          ` — ${description}`
        )
      )
    )
  );
}

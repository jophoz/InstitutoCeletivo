// Diálogo "Importar textos": cola ou abre o documento com os textos da página e preenche os blocos.
// Entra como alteração não salva, num passo só do desfazer. Leitura em state/importText.js.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { importText, templateText } from "../state/importText.js";

export function ImportText({ open, onClose, sections, schema, media, onApply }) {
  const dialog = useRef(null);
  const [text, setText] = useState("");
  useLayoutEffect(() => {
    const d = dialog.current;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const result = useMemo(() => (open && text.trim() ? importText(text, { sections, schema, media: [...media.values()] }) : null),
    [open, text, sections, schema, media]);

  async function openFile(e) {
    const file = e.target.files[0];
    e.target.value = ""; // permite escolher o mesmo arquivo de novo
    if (file) setText(await file.text());
  }

  function downloadTemplate() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([templateText(schema)], { type: "text/markdown" }));
    link.download = "modelo-landing.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return (
    <dialog ref={dialog} className="picker import-text" aria-labelledby="import-title" onClose={onClose}>
      <div className="picker-head">
        <h2 id="import-title">Importar textos</h2>
        <button type="button" className="btn btn-sm btn-outline" onClick={() => dialog.current.close()}>Fechar</button>
      </div>
      <div className="field">
        <label htmlFor="import-field">Cole o documento com os textos da página</label>
        <textarea id="import-field" rows={8} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </div>
      <div className="field">
        <label htmlFor="import-file">Ou abra o arquivo (.md ou .txt)</label>
        <input id="import-file" type="file" accept=".md,.txt,text/markdown,text/plain" onChange={openFile} />
      </div>
      <div aria-live="polite">
        {result?.error && <p className="msg error">{result.error}</p>}
        {result?.sections && (
          <>
            <p><strong>A página terá {result.names.length} blocos:</strong> {result.names.join(", ")}.</p>
            {result.removed.length > 0 && <p><strong>Saem da página:</strong> {result.removed.join(", ")}.</p>}
            {result.notes.length > 0 && (
              <>
                <p><strong>Para conferir:</strong></p>
                <ul>{result.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </>
            )}
          </>
        )}
      </div>
      <button type="button" className="btn" disabled={!result?.sections}
        onClick={() => { onApply(result.sections); setText(""); onClose(); }}>Preencher a página</button>
      <p className="hint">Nada é salvo nem publicado ainda.</p>
      <div className="import-template">
        <p>Vai escrever em uma conversa sem acesso ao site? Envie este modelo ao Claude.</p>
        <button type="button" className="btn btn-sm btn-outline" onClick={downloadTemplate}>Baixar modelo</button>
      </div>
    </dialog>
  );
}

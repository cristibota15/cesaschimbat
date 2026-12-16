"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { clientApi, failureMessage } from "@/lib/client-api";
import { displayKey } from "@/lib/document";
import type { AssistantAnswer } from "@/lib/types";
import { articlePath } from "@/lib/urls";

/** "[1]" markers become links to the citation list below the answer. */
function AnswerText({ text, id }: { text: string; id: string }) {
  return (
    <>
      {text.split("\n").filter(Boolean).map((para, i) => (
        <p key={i}>
          {para.split(/(\[\d{1,2}\])/).map((part, j) => {
            const m = /^\[(\d{1,2})\]$/.exec(part);
            return m ? (
              <a key={j} href={`#${id}-c${m[1]}`} className="cite-ref" aria-label={`Citatul ${m[1]}`}>
                [{m[1]}]
              </a>
            ) : (
              <Fragment key={j}>{part}</Fragment>
            );
          })}
        </p>
      ))}
    </>
  );
}

export function AssistantForm({ act }: { act: { id: string; label: string; title: string } | null }) {
  const [question, setQuestion] = useState("");
  const [onlyAct, setOnlyAct] = useState(!!act);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setAnswer(null);
    const r = await clientApi<AssistantAnswer>("/v1/assistant/ask", {
      method: "POST",
      body: { question, ...(act && onlyAct ? { actId: act.id } : {}) },
    });
    setBusy(false);
    if (r.ok) {
      setAnswer(r.data);
      return;
    }
    if (r.error === "QUOTA_EXCEEDED") setError("Ați atins numărul de întrebări pe zi pentru planul dvs. Puteți reveni mâine.");
    else if (r.error === "ASSISTANT_DISABLED") setError("Asistentul nu este activat pe acest server.");
    else if (r.error === "VALIDATION_FAILED") setError("Întrebarea trebuie să aibă între 5 și 1000 de caractere.");
    else setError(failureMessage(r));
  }

  return (
    <div className="stack">
      <form onSubmit={ask} className="stack">
        <div className="field">
          <label htmlFor="question" className="field-label">
            Întrebarea dvs.
          </label>
          <textarea
            id="question"
            rows={4}
            maxLength={1000}
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="de ex. Câte zile de concediu de odihnă are dreptul un salariat?"
          />
          <span className="hint">{question.length}/1000</span>
        </div>
        {act ? (
          <label>
            <input type="checkbox" checked={onlyAct} onChange={(e) => setOnlyAct(e.target.checked)} /> Doar în {act.label} ({act.title.slice(0, 80)}
            {act.title.length > 80 ? "…" : ""})
          </label>
        ) : null}
        <p className="actions">
          <button type="submit" className="button" disabled={busy || question.trim().length < 5}>
            {busy ? "Se caută în texte…" : "Întreabă"}
          </button>
        </p>
      </form>
      {busy ? (
        <p className="loading" role="status">
          Căutăm articolele relevante și verificăm citatele. Durează de obicei sub un minut.
        </p>
      ) : null}
      {error ? (
        <p className="form-message form-message-error" role="alert">
          {error}
        </p>
      ) : null}
      {answer ? (
        <section className="assistant-answer" aria-live="polite" aria-labelledby="answer-h">
          <h2 id="answer-h">Răspuns</h2>
          {answer.status === "withheld" ? (
            <div className="notice notice-warn">
              <p>{answer.answer}</p>
            </div>
          ) : answer.status === "answered" ? (
            <AnswerText text={answer.answer} id={answer.id} />
          ) : (
            <div className="notice notice-info">
              <p>{answer.answer}</p>
            </div>
          )}
          {answer.citations.length ? (
            <>
              <h3>Surse citate</h3>
              <ol className="citations">
                {answer.citations.map((c) => (
                  <li key={c.n} id={`${answer.id}-c${c.n}`}>
                    <Link href={articlePath(c.actSlug, c.articleKey)}>
                      {c.heading || `Art. ${displayKey(c.articleKey)}`} · {c.actTitle}
                    </Link>
                    {c.validationStatus !== "VERIFIED" ? <span className="muted"> (text neverificat cu sursa oficială)</span> : null}
                    <blockquote>„{c.quote}”</blockquote>
                  </li>
                ))}
              </ol>
            </>
          ) : null}
          <p className="fine">{answer.disclaimer}</p>
          <p className="fine">
            Întrebări rămase azi: {answer.quota.remaining} din {answer.quota.limit}.
          </p>
        </section>
      ) : null}
    </div>
  );
}

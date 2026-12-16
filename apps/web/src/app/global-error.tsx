"use client";

// Replaces the root layout when it fails, so it carries its own minimal styling.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="ro">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: "40rem", margin: "4rem auto", padding: "0 1.25rem", lineHeight: 1.5, color: "#1c1b19", background: "#faf8f3" }}>
        <title>Serviciul este temporar indisponibil</title>
        <h1 style={{ fontFamily: "Charter, 'Iowan Old Style', Georgia, serif", fontWeight: 600 }}>Serviciul este temporar indisponibil</h1>
        <p>Nu am putut încărca pagina. Încercați din nou în câteva momente.</p>
        <p>
          <button type="button" onClick={() => retry()} style={{ font: "inherit", padding: ".5rem 1rem" }}>
            Încearcă din nou
          </button>
        </p>
      </body>
    </html>
  );
}

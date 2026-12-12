import { useEffect, useState } from "react";
import { playStory, type StoryCard } from "./lib/story";

const PACE_MS = 1_800;

export function TryIt({ onOpenDashboard }: { onOpenDashboard: () => void }) {
  const [cards, setCards] = useState<StoryCard[]>();
  const [shown, setShown] = useState(0);
  const [failed, setFailed] = useState(false);
  const playing = cards !== undefined && shown < cards.length;

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      setShown((n) => n + 1);
    }, PACE_MS);
    return () => {
      clearTimeout(id);
    };
  }, [playing, shown]);

  const play = () => {
    setFailed(false);
    setCards(undefined);
    setShown(0);
    playStory().then(
      (next) => {
        setCards(next);
        setShown(1);
      },
      () => {
        setFailed(true);
      },
    );
  };

  return (
    <>
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <span>AgentSpend</span>
          <span className="pill demo">Demo mode</span>
        </div>
      </header>
      <main id="main" className="story">
        <section className="card" aria-label="Try AgentSpend">
          <h1>Watch an AI agent try to spend your money</h1>
          <p className="lead">
            AgentSpend is a spending account for an AI agent. You set the rules,
            and the agent cannot break them.
          </p>
          <ol>
            <li>Pick a story.</li>
            <li>Watch the agent try to pay.</li>
            <li>See what was refused and why.</li>
          </ol>
          <p className="muted">
            The story: one honest bill, then four bills that should never be
            paid. It needs no wallet and no keys. Only the blockchain is
            simulated, in your browser.
          </p>
          <div className="row">
            <button type="button" className="btn primary" onClick={play}>
              {cards ? "Play the story again" : "Play the story"}
            </button>
            {playing ? (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setShown(cards.length);
                }}
              >
                Skip ahead
              </button>
            ) : null}
            <button type="button" className="btn" onClick={onOpenDashboard}>
              Open the full dashboard
            </button>
          </div>
          {failed ? (
            <p role="alert" className="error">
              The story could not run. Open the full dashboard instead.
            </p>
          ) : null}
        </section>
        {cards ? (
          <ol className="story-cards" aria-live="polite">
            {cards.slice(0, shown).map((c) => (
              <li key={c.title} className={`story-card ${c.kind}`}>
                <h2>{c.title}</h2>
                <p className="verdict-line">{c.verdict}</p>
                <details>
                  <summary>Details</summary>
                  <p>{c.chain}</p>
                  <dl className="facts">
                    {c.facts.map((f) => (
                      <div key={f.label}>
                        <dt>{f.label}</dt>
                        <dd className="mono">{f.value}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </li>
            ))}
          </ol>
        ) : null}
      </main>
    </>
  );
}

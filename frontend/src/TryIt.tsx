import { useEffect, useRef, useState } from "react";
import { playStory, type StoryCard } from "./lib/story";
import { Brand, ThemeButton, useTheme } from "./theme";

const PACE_MS = 4_000;

export function TryIt({
  onOpenDashboard,
  onViewLive,
}: {
  onOpenDashboard: () => void;
  onViewLive?: (() => void) | undefined;
}) {
  const [cards, setCards] = useState<StoryCard[]>();
  const [shown, setShown] = useState(0);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [theme, toggleTheme] = useTheme();
  const list = useRef<HTMLOListElement>(null);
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

  useEffect(() => {
    if (shown > 0)
      list.current?.children[shown - 1]?.scrollIntoView({ block: "nearest" });
  }, [shown]);

  const play = () => {
    setFailed(false);
    setCards(undefined);
    setShown(0);
    setStarted(true);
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

  // Focus follows the newest card, so a keyboard or screen reader user lands on it.
  const focusNewest = (count: number) => {
    requestAnimationFrame(() => {
      (list.current?.children[count - 1] as HTMLElement | undefined)?.focus();
    });
  };

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <Brand>
          <span className="pill demo">Demo mode</span>
        </Brand>
        <div className="top-actions">
          <ThemeButton theme={theme} toggle={toggleTheme} />
        </div>
      </header>
      <main id="main" className="story">
        <section className="card" aria-label="Try AgentSpend">
          <h1>Watch an AI agent try to spend your money</h1>
          <p className="lead">
            AgentSpend is a spending account for an AI agent. You set the rules,
            and the agent cannot break them.
          </p>
          <ol className="steps">
            <li>Press play.</li>
            <li>Watch the agent try to pay.</li>
            <li>See what was refused and why.</li>
          </ol>
          <p className="muted">
            The story: one honest bill, then four bills that should never be
            paid. It needs no wallet and no keys. The blockchain is simulated in
            your browser and the checks are the library's own, not the compiled
            validators. For refusals on a real chain, see the preprod account.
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
                  focusNewest(cards.length);
                }}
              >
                Skip ahead
              </button>
            ) : null}
            <button type="button" className="btn" onClick={onOpenDashboard}>
              Open the full dashboard
            </button>
            {onViewLive ? (
              <button type="button" className="btn" onClick={onViewLive}>
                View the real preprod account (read-only snapshot)
              </button>
            ) : null}
          </div>
          {failed ? (
            <p role="alert" className="error">
              The story could not run. Open the full dashboard instead.
            </p>
          ) : null}
        </section>
        {started ? (
          <ol
            ref={list}
            className="story-cards"
            aria-live="polite"
            aria-label="The agent's inbox"
          >
            {(cards ?? []).slice(0, shown).map((c, i) => (
              <li
                key={c.title}
                className={`story-card ${c.kind}`}
                tabIndex={-1}
                ref={(el) => {
                  if (el && i === shown - 1 && !el.dataset.seen) {
                    el.dataset.seen = "1";
                    focusNewest(shown);
                  }
                }}
              >
                <p className="eyebrow">
                  {c.kind === "paid"
                    ? "Agent paid"
                    : c.kind === "refused"
                      ? "Agent refused"
                      : "Owner"}
                </p>
                <h2>{c.title}</h2>
                <p className="verdict-line">{c.verdict}</p>
                <details>
                  <summary>
                    Details<span className="sr-only"> of {c.title}</span>
                  </summary>
                  <p>{c.chain}</p>
                  {c.facts.length > 0 ? (
                    <dl className="facts">
                      {c.facts.map((f) => (
                        <div key={f.label}>
                          <dt>{f.label}</dt>
                          <dd className="mono">{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </details>
              </li>
            ))}
          </ol>
        ) : null}
      </main>
    </>
  );
}

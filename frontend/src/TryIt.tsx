import { useEffect, useRef, useState } from "react";
import { STEPS } from "./lib/steps";
import type { StoryCard } from "./lib/story";
import { Tabs, tabPanel } from "./Tabs";
import { ValidatorCheck } from "./ValidatorCheck";

const PACE_MS = 3_500;

type DemoTab = "story" | "attack" | "validators";

const TABS: [DemoTab, string][] = [
  ["story", "Story"],
  ["attack", "Try an attack"],
  ["validators", "Real validators"],
];

export function TryIt({
  play,
  onBusy,
  slotRef,
}: {
  play: () => Promise<StoryCard[]>;
  /** Told whether a story is loading or playing, so background work can wait. */
  onBusy?: ((busy: boolean) => void) | undefined;
  /** Where the dashboard puts its attack card once it has loaded. */
  slotRef?: ((el: HTMLElement | null) => void) | undefined;
}) {
  const [tab, setTab] = useState<DemoTab>("story");
  const [cards, setCards] = useState<StoryCard[]>();
  const [shown, setShown] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const playing = cards !== undefined && shown < cards.length;

  useEffect(() => {
    onBusy?.(loading || playing);
  }, [loading, playing, onBusy]);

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

  const start = () => {
    if (loading || playing) return;
    setLoading(true);
    setFailed(false);
    setCards(undefined);
    setShown(0);
    play()
      .then(
        (next) => {
          setCards(next);
          setShown(1);
        },
        () => {
          setFailed(true);
        },
      )
      .finally(() => {
        setLoading(false);
      });
  };

  // Focus moves only when the user asks to skip, never as the story plays.
  const skip = () => {
    if (!cards) return;
    setShown(cards.length);
    requestAnimationFrame(() => {
      (
        list.current?.children[cards.length - 1] as HTMLElement | undefined
      )?.focus();
    });
  };

  return (
    <div className="demo">
      <Tabs
        label="Agent demo"
        base="demo"
        tabs={TABS}
        value={tab}
        onChange={setTab}
      />
      <div
        className="demo-panel story"
        {...tabPanel("demo", "story")}
        hidden={tab !== "story"}
      >
        <section className="card intro" aria-labelledby="intro-title">
          <header className="card-head">
            <h2 id="intro-title">Watch an AI agent try to spend your money</h2>
          </header>
          <div className="card-body">
            <p className="lead">
              AgentSpend is a spending account for an AI agent. You set the
              rules, and the agent cannot break them.
            </p>
            <div className="row actions">
              <button
                type="button"
                className="btn primary"
                aria-disabled={loading || playing}
                onClick={start}
              >
                {loading
                  ? "Loading the story…"
                  : playing
                    ? "Playing…"
                    : cards
                      ? "Play the story again"
                      : "Play the story"}
              </button>
              {playing ? (
                <button type="button" className="btn quiet" onClick={skip}>
                  Skip ahead
                </button>
              ) : null}
            </div>
            {failed ? (
              <p role="alert" className="error">
                The story could not run. Open the dashboard from the sidebar
                instead.
              </p>
            ) : null}
            <p className="muted fine">
              No wallet or keys needed. The agent is scripted and the chain is
              simulated in your browser, so AgentSpend's own off-chain code
              checks the rules here, not the compiled validators. The Real
              validators tab runs those. The preprod account shows refusals on a
              real chain.
            </p>
          </div>
        </section>
        <section className="inbox">
          <div className="inbox-head">
            <h2 id="inbox-title">The story, step by step</h2>
          </div>
          <ol
            ref={list}
            className="story-cards"
            aria-live="polite"
            aria-labelledby="inbox-title"
          >
            {STEPS.map((step, i) => {
              const c = cards && i < shown ? cards[i] : undefined;
              if (!c)
                return (
                  <li key={step.title} className="story-card pending">
                    <h3>{step.title}</h3>
                  </li>
                );
              return (
                <li
                  key={step.title}
                  className={`story-card ${c.kind}${i === shown - 1 ? " latest" : ""}`}
                  tabIndex={-1}
                >
                  <p className="eyebrow">{c.label}</p>
                  <h3>{c.title}</h3>
                  {c.ask ? (
                    <p className="ask">The agent is told: “{c.ask}”</p>
                  ) : null}
                  {c.call ? <p className="call mono">{c.call}</p> : null}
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
                            <dd>{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}
                  </details>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
      <div
        className="demo-panel"
        {...tabPanel("demo", "attack")}
        hidden={tab !== "attack"}
      >
        <div ref={slotRef} className="attack-slot" />
      </div>
      <div
        className="demo-panel"
        {...tabPanel("demo", "validators")}
        hidden={tab !== "validators"}
      >
        <ValidatorCheck />
      </div>
    </div>
  );
}

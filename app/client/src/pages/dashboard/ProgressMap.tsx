// The progress map (one tile per taxonomy topic, in its group's stage) and the selected topic's detail.
import { useState } from 'react';
import { Button, Chip, HoverCard, Level, topicName } from '../../ui';
import { Clock, Play } from '../../ui/icons';
import { ago, dm, Legend, localDay, mBin, plural, Ring, type Stats, type TopicRow } from './heat';

/** Groups in taxonomy order (`stats.topics` already follows it). */
export function groupsOf(topics: TopicRow[]) {
  const out: { name: string; topics: TopicRow[] }[] = [];
  for (const t of topics) (out.find((g) => g.name === t.group) ?? (out[out.push({ name: t.group, topics: [] }) - 1])).topics.push(t);
  return out;
}

export function ProgressMap({ stats, today, selected, onSelect, startTopic, onStart, off, onPractise, onOpen }: {
  stats: Stats; today: string; selected: string; onSelect(t: string): void;
  startTopic: string | null; // the topic of the first problem on an empty gym: its tile says "Start here"
  onStart(): void; off: boolean; // the start tile opens that first problem; off = the coach cannot be asked
  onPractise(t: TopicRow): void; onOpen(id: string): void;
}) {
  const groups = groupsOf(stats.topics);
  const byTopic = new Map(stats.topics.map((t) => [t.topic, t]));
  const practised = stats.topics.filter((t) => t.practised).length, stale = stats.topics.filter((t) => t.stale).length;
  const card = (key: string) => {
    const t = byTopic.get(key.slice(2));
    if (!t) return null;
    if (!t.practised) return <><b>{topicName(t.topic)}</b> · never practised{t.problems ? ` · ${plural(t.problems, 'problem')} ready` : ''}</>;
    return <><b>{topicName(t.topic)}</b> · mastery {t.mastery} · {t.solved} of {plural(t.problems, 'problem')} solved · last {dm(localDay(t.lastPractised!))}{t.stale ? ' · stale: mastery fades with time' : ''}</>;
  };
  return (
    <section className="map panel" aria-label="Progress map">
      <div className="map-main">
        <header className="panel-head"><h2 className="panel-title">Progress map</h2><span className="panel-sub num">{practised} of {stats.topics.length} topics practised</span></header>
        <HoverCard render={card}>
          <div className="stages">
            {groups.map((gr, i) => {
              const done = gr.topics.filter((t) => t.practised).length, next = groups[i + 1], cols = gr.topics.length > 5 ? 2 : 1;
              return (
                <div key={gr.name} className={`stage${done ? ' is-on' : ''}${next && next.topics.some((t) => t.practised) ? ' is-linked' : ''}`} style={{ '--cols': cols } as React.CSSProperties}>
                  <div className="stage-head">
                    <span className="stage-ring"><Ring frac={done / gr.topics.length} size={24} sw={3} /><b className="num">{i + 1}</b></span>
                    <span className="stage-name">{gr.name}</span><span className="stage-count num">{done}/{gr.topics.length}</span>
                  </div>
                  <div className="stage-tiles" style={{ gridTemplateRows: `repeat(${Math.ceil(gr.topics.length / cols)}, auto)` }}>
                    {gr.topics.map((t) => {
                      const start = t.topic === startTopic;
                      return (
                        <button key={t.topic} type="button" data-card={`t:${t.topic}`} data-topic={t.topic} aria-pressed={t.topic === selected} onClick={() => { onSelect(t.topic); if (start) onStart(); }}
                          className={['tile', mBin(t), t.stale && 'is-stale', t.topic === selected && 'is-selected', start && 'is-start'].filter(Boolean).join(' ')}>
                          {t.practised && (
                            <span className="tile-top">
                              <b className="tile-num num">{t.mastery}</b><span className="tile-solved num">{t.solved}/{t.problems}</span>
                              {t.stale && <Clock className="tile-stale" role="img" aria-label="stale" />}
                            </span>
                          )}
                          <span className="tile-name">{topicName(t.topic)}</span>
                          {start && <span className="tile-start"><Play aria-hidden="true" />Start here</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </HoverCard>
        <div className="legends">
          <Legend pre="mastery 0" steps={[['h1', '1'], ['h2', '20'], ['h3', '40'], ['h4', '60'], ['h5', '80']]} post="100" />
          <span className="legend"><i className="cell is-never" />never practised</span>
          <span className="legend" data-tip="Mastery fades with time: a topic solved long ago shows a low number until it is practised again"><Clock aria-hidden="true" />stale 21+ days, mastery fading<b className="num">{stale}</b></span>
          <span className="legend"><b className="num">n/m</b>problems solved</span>
        </div>
      </div>
      {byTopic.get(selected) && <TopicDetail key={selected} t={byTopic.get(selected)!} stats={stats} today={today} showPractise={startTopic === null} off={off} onPractise={onPractise} onOpen={onOpen} />}
    </section>
  );
}

function TopicDetail({ t, stats, today, showPractise, off, onPractise, onOpen }: {
  t: TopicRow; stats: Stats; today: string; showPractise: boolean; off: boolean; onPractise(t: TopicRow): void; onOpen(id: string): void;
}) {
  const [all, setAll] = useState(false);
  // weakest first: unsolved, then the lowest score; the same problems the server counted for this topic
  const list = stats.problems.filter((p) => p.topics.includes(t.topic))
    .sort((a, b) => Number(a.status === 'solved') - Number(b.status === 'solved') || (a.score ?? -1) - (b.score ?? -1));
  const shown = all ? list : list.slice(0, 4);
  const cell = (n: number) => (n === 0 ? 'h0' : 'h' + Math.min(5, n + 1));
  return (
    <aside className="topic" aria-label="Selected topic" data-topic={t.topic}>
      <div className="topic-info">
        <div className="topic-head">
          <i className={`cell cell-badge ${mBin(t)}`} data-tip={t.practised ? `mastery ${t.mastery} of 100` : 'never practised'}>{t.practised ? t.mastery : ''}</i>
          <div><b className="topic-name">{topicName(t.topic)}</b><span className="topic-group">{t.group}</span></div>
          {t.stale && <span className="verdict verdict-tle"><Clock aria-hidden="true" />stale</span>}
        </div>
        <dl className="topic-stats">
          <div data-tip={`${t.solved} of the ${plural(t.problems, 'problem')} in this topic solved`}><dt>solved</dt><dd className="num" data-f="solved">{t.solved}<span>/{t.problems}</span></dd></div>
          <div><dt>first try</dt><dd className="num" data-f="first">{t.firstTryRate === null ? '–' : Math.round(t.firstTryRate * 100) + '%'}</dd></div>
          <div><dt>avg wrong</dt><dd className="num" data-f="wrong">{t.avgWrong === null ? '–' : t.avgWrong.toFixed(1)}</dd></div>
          <div><dt>last</dt><dd className="num" data-f="last">{t.lastPractised ? ago(localDay(t.lastPractised), today) : '–'}</dd></div>
        </dl>
        <div className="topic-levels">
          <span>solved by level</span>
          {t.byLevel.map((n, i) => (
            <span key={i} className="lvcol">{t.byLevelTotal[i]
              ? <i className={`cell ${cell(n)}`} data-n={n} data-tip={`Level ${i + 1}: ${n} of ${t.byLevelTotal[i]} solved`}>{n}/{t.byLevelTotal[i]}</i>
              : <i className="cell is-none" data-n={n} data-tip={`Level ${i + 1}: no problems yet`}>–</i>}<small className="num">L{i + 1}</small></span>
          ))}
        </div>
      </div>
      <div className="topic-list">
        {list.length > 0 && (
          <ul className="topic-problems">
            {shown.map((p) => (
              <li key={p.id}>
                <button type="button" className="tp-row" data-tip={`Open ${p.title}`} onClick={() => onOpen(p.id)}>
                  <i className={`glyph glyph-${p.status}`} role="img" aria-label={p.status} />
                  <span className="t-title">{p.title}{p.set && <> <Chip className="chip-weekly">Weekly</Chip></>}</span><Level n={p.level} />
                  <span className="num" data-tip={p.score === null ? 'no score yet' : `score ${p.score}`}>{p.score === null ? '–' : p.score}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="topic-foot">
          {list.length > 4 && <button type="button" className="more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `+${list.length - 4} more`}</button>}
          <span className="space" />
          {showPractise && <Button size="sm" icon={Play} disabled={off} tip={off ? 'The coach is unavailable' : `Ask the coach for a ${topicName(t.topic)} problem`} onClick={() => onPractise(t)}>Practise</Button>}
        </div>
      </div>
    </aside>
  );
}

// Social → one circle → leaderboard. Weekly and monthly rankings are built by the server from
// members who explicitly share workout activity. This view shows the returned, already-safe
// summaries and never reads another person's profile.
import { useEffect, useId, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { socialEnabled } from '../lib/modules.js'
import { getCircleLeaderboard, socialError } from '../lib/social-api.js'
import { leaderboardPeriodRange, shiftLeaderboardPeriod } from '../lib/social-activity.js'
import { fmtDate, fmtDateRange, fmtVol, todayISO } from '../lib/format.ts'
import { fmtDuration } from '../lib/duration.js'
import { socialCall } from '../social/social-call.js'
import {
  SocialBadge, SocialButton, SocialCard, SocialEmptyState, SocialNotice,
} from '../social/components/index.js'
import { Segmented } from '../components/ui.jsx'

const CATEGORY_KEYS = ['overall', 'consistency', 'improvement']

export default function SocialCircleLeaderboard() {
  const { id } = useParams()
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const on = socialEnabled(S) && !!user
  const today = todayISO()
  const [period, setPeriod] = useState('week')
  const [category, setCategory] = useState('overall')
  const [anchor, setAnchor] = useState(today)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const periodLabelId = useId()
  const rankLabelId = useId()
  const periodTitleId = useId()
  const sharedTitleId = useId()

  useEffect(() => {
    if (!on || !id) return undefined
    let live = true
    setLoading(true)
    setError('')
    socialCall(() => getCircleLeaderboard(id, { period, date: anchor }))
      .then(res => { if (live) setData(res) })
      .catch(e => {
        if (!live) return
        setData(null)
        setError(socialError(e))
      })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [id, period, anchor, on, reload])

  const back = () => nav('/social/circles/' + id)

  if (!S || !user) {
    return <div className="social-page">
      <div className="social-page-top">
        <SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/social/circles')}>{t('Circles')}</SocialButton>
      </div>
      <SocialEmptyState icon="personCircle" title={t('Circles need a signed-in profile.')} />
    </div>
  }

  const periodTitle = data && leaderboardPeriodRange(period, today)?.start === data.period.start
    ? (period === 'week' ? t('This week') : t('This month'))
    : data ? fmtDateRange(data.period.start, data.period.end, true) : ''
  const currentRange = leaderboardPeriodRange(period, today)
  const nextDisabled = !data || !currentRange || data.period.end >= currentRange.end
  const entriesById = new Map((data?.entries || []).map(entry => [entry.id, entry]))
  const ranking = data ? data.rankings?.[category] || [] : []

  // Moving a week or month keeps the new period's start as the next anchor. Switching between
  // week and month starts from the period being left, not from today.
  const choosePeriod = next => {
    if (next === period) return
    setPeriod(next)
    setAnchor(data?.period.start || today)
  }
  const movePeriod = steps => {
    if (!data) return
    setAnchor(shiftLeaderboardPeriod(period, data.period.start, steps))
  }

  return <div className="social-page social-leaderboard">
    <div className="social-page-top">
      <SocialButton variant="quiet" icon="chevronLeft" onClick={back}>{t('Back')}</SocialButton>
    </div>

    <div className="hdr social-hdr">
      <div>
        <h1>{t('Leaderboard')}</h1>
        {data?.circle?.name && <div className="sub">{data.circle.name}</div>}
      </div>
    </div>

    {!on
      ? <SocialEmptyState icon="personCircle" title={t('Social has to be turned on in Settings to use circles.')} />
      : <>
        {data && !data.viewer?.sharing && <SocialNotice tone="info" icon="lock"
          title={t('You are not sharing workout activity')}>
          <p>{t('You can still see members who share. Turn on sharing in Settings to appear on this leaderboard.')}</p>
          <div className="social-leaderboard-notice-action">
            <SocialButton size="sm" icon="lock" onClick={() => nav('/settings/social')}>{t('Open Settings')}</SocialButton>
          </div>
        </SocialNotice>}

        <div className="social-leaderboard-controls">
          <div className="social-leaderboard-control">
            <h2 className="social-leaderboard-control-label" id={periodLabelId}>{t('Period')}</h2>
            <Segmented ariaLabelledby={periodLabelId} value={period} onChange={choosePeriod}
              options={[{ value: 'week', label: t('Week') }, { value: 'month', label: t('Month') }]} />
          </div>
          <div className="social-leaderboard-control">
            <h2 className="social-leaderboard-control-label" id={rankLabelId}>{t('Rank by')}</h2>
            <Segmented ariaLabelledby={rankLabelId} value={category} onChange={setCategory}
              options={CATEGORY_KEYS.map(value => ({ value, label: value === 'overall' ? t('Overall') : value === 'consistency' ? t('Consistency') : t('Improvement') }))} />
          </div>
        </div>

        {loading
          ? <p className="social-loading" role="status">{t('Loading…')}</p>
          : error
            ? <SocialEmptyState icon="warning" title={t('Something went wrong.')}
              action={<SocialButton variant="primary" onClick={() => setReload(n => n + 1)}>{t('Try again')}</SocialButton>}>
              <p>{error}</p>
            </SocialEmptyState>
            : data && <>
              <section className="social-block social-leaderboard-board" aria-labelledby={periodTitleId}>
                <div className="social-leaderboard-period">
                  <SocialButton size="sm" variant="quiet" icon="chevronLeft" aria-label={t('Previous')}
                    onClick={() => movePeriod(-1)} />
                  <h2 id={periodTitleId}>{periodTitle}</h2>
                  <SocialButton size="sm" variant="quiet" icon="chevronRight" aria-label={t('Next')}
                    disabled={nextDisabled} onClick={() => movePeriod(1)} />
                </div>

                {data.entries.length === 0
                  ? <SocialEmptyState icon="personCircle" title={t('No one is sharing workout activity yet.')} />
                  : <SocialCard className="social-leaderboard-card">
                    <ol className="social-leaderboard-list">
                      {ranking.map(row => {
                        const entry = entriesById.get(row.userId)
                        if (!entry) return null
                        return <li className="social-leaderboard-row" key={row.userId}>
                          <span className="social-leaderboard-rank">{row.rank}</span>
                          <div className="social-leaderboard-main">
                            <div className="social-leaderboard-name">
                              <span className="social-leaderboard-name-text">{entry.name || t('Someone')}</span>
                              {entry.isYou && <SocialBadge tone="accent">{t('You')}</SocialBadge>}
                            </div>
                            <p className="social-leaderboard-score">{t('{0} points', row.points)}</p>
                            <p className="social-leaderboard-line">
                              {t('Overall')} {entry.overall} · {t('Consistency')} {entry.consistency} · {t('Improvement')} {entry.improvement}
                            </p>
                            <dl className="social-leaderboard-breakdown">
                              <div><dt>{t('Active days')}</dt><dd>{entry.activeDays}</dd></div>
                              <div><dt>{t('Streak')}</dt><dd>{entry.longestStreak}</dd></div>
                              <div><dt>{t('Workouts')}</dt><dd>{entry.workouts}</dd></div>
                              <div><dt>{t('Improvements')}</dt><dd>{entry.improvements}</dd></div>
                              <div><dt>{t('Volume')}</dt><dd>{fmtVol(entry.volume, entry.unit)}</dd></div>
                            </dl>
                          </div>
                        </li>
                      })}
                    </ol>
                  </SocialCard>}
              </section>

              <section className="social-block" aria-labelledby={sharedTitleId}>
                <h2 className="social-section-title" id={sharedTitleId}>{t('Shared workouts')}</h2>
                {data.events.length === 0
                  ? <p className="social-muted social-pad">{t('No shared workouts in this period.')}</p>
                  : <SocialCard className="social-leaderboard-card">
                    <ul className="social-leaderboard-events">
                      {data.events.map(event => {
                        const owner = entriesById.get(event.userId)
                        return <li className="social-leaderboard-event" key={event.id}>
                          <div className="social-event-main">
                            <strong>{event.name || t('Workout')}</strong>
                            <span>{owner?.name || t('Someone')} · {fmtDate(event.date, false, true)}</span>
                          </div>
                          <div className="social-event-meta">
                            <span>{fmtDuration(event.duration)}</span>
                            <span>{fmtVol(event.volume, event.unit)}</span>
                            <span>{t('{0} points', event.points)}</span>
                          </div>
                        </li>
                      })}
                    </ul>
                  </SocialCard>}
                {data.eventsTruncated && <p className="social-muted">{t('Showing the most recent shared workouts.')}</p>}
              </section>

              <details className="social-scoring-help">
                <summary>{t('How scoring works')}</summary>
                <div className="social-scoring-copy">
                  <p><strong>{t('Overall')}</strong> = {t('Consistency')} + {t('Improvement')}</p>
                  <p><strong>{t('Consistency')}</strong>: {t('10 points for each active day, a day with at least one shared workout, plus 2 for each day of your longest streak, up to 7 streak days. The streak points sit on the first shared workout of that day.')}</p>
                  <p><strong>{t('Improvement')}</strong>: {t('The best Epley estimate from your completed working sets compared with your earlier shared best for the same exercise. 1 to 12 reps, up to 20 points for an exercise and up to 30 for a workout. There are no points the first time an exercise appears, or for assisted exercises.')} {t('Each whole percent of improvement is worth one point.')}</p>
                </div>
              </details>
            </>}
      </>}
  </div>
}

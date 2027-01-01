'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  ChevronLeft,
  Moon,
  ChevronRight,
  X,
  Sun,
  UsersRound,
} from 'lucide-react';
import { BookCtaLink } from '@/components/book-cta-link';
import { fetchAvailability, type PublicRestaurantDto } from '@/lib/api-client';
import { addDays, dateLabel, isClosed, nextServiceDate } from './signature-days';
import styles from './signature.module.css';

type Props = {
  name: string;
  restaurantId: string;
  restaurantSlug: string;
  hours: PublicRestaurantDto['openingHours'];
  closures?: PublicRestaurantDto['closures'];
  today: string;
  initialDate: string;
  initialParty: number;
  initialTime?: string;
  initialTimes: string[] | null;
  bookUrl: string;
  track: boolean;
  source?: string;
  testBooking?: string;
};

// Même découpage que le formulaire de réservation.
function service(time: string) {
  if (time >= '18:00') return 'Dîner';
  if (time >= '11:00' && time < '15:00') return 'Déjeuner';
  return 'Autres';
}

export function SignatureReservation({
  name,
  today,
  initialDate,
  initialParty,
  initialTime,
  initialTimes,
  hours,
  closures,
  bookUrl,
  testBooking,
  ...tracking
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<'party' | 'date' | 'times' | 'form'>();
  const [month, setMonth] = useState(initialDate.slice(0, 7) + '-01');
  function openPanel(value: typeof panel) {
    if (value === 'date') setMonth(date.slice(0, 7) + '-01');
    setPanel(value);
    dialog.current?.showModal();
  }
  const [party, setParty] = useState(initialParty);
  const [date, setDate] = useState(initialDate);
  const [times, setTimes] = useState<string[] | null | undefined>(initialTimes);
  const [preferred, setPreferred] = useState(initialTime);
  const [suggestion, setSuggestion] = useState<string>();
  const [revision, setRevision] = useState(0);
  const lastDay = addDays(today, 89);
  const tomorrow = addDays(today, 1);
  const { restaurantSlug } = tracking;

  function refresh() {
    setTimes(undefined);
    setSuggestion(undefined);
    setRevision((n) => n + 1);
  }

  function chooseDay(value: string) {
    if (!value || value === date || value < today || value > lastDay) return;
    setDate(value);
    refresh();
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      let options = initialTimes;
      if (revision) {
        const result = await fetchAvailability(restaurantSlug, {
          date,
          partySize: party,
          testBooking,
        });
        if (cancelled) return;
        options = result?.slots.filter((slot) => slot.available).map((slot) => slot.time) ?? null;
        setTimes(options);
      }
      if (options?.length === 0) {
        const next = nextServiceDate(date, hours, closures);
        if (!next || next > lastDay) return;
        const result = await fetchAvailability(restaurantSlug, {
          date: next,
          partySize: party,
          testBooking,
        });
        if (!cancelled && result?.slots.some((slot) => slot.available)) setSuggestion(next);
      }
    }
    const timer = window.setTimeout(load, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [restaurantSlug, date, party, revision, initialTimes, lastDay, hours, closures, testBooking]);

  const previousMonth = addDays(month, -1).slice(0, 7) + '-01';
  const nextMonth = addDays(month, 32).slice(0, 7) + '-01';
  const monthLength = Number(addDays(nextMonth, -1).slice(-2));
  const selected =
    preferred && times?.includes(preferred)
      ? preferred
      : (preferred && times?.find((t) => service(t) === service(preferred))) || times?.[0];
  const groups = [
    { label: 'Déjeuner', Icon: Sun },
    { label: 'Dîner', Icon: Moon },
    { label: 'Autres', Icon: Clock3 },
  ]
    .map((group) => ({ ...group, slots: times?.filter((t) => service(t) === group.label) ?? [] }))
    .filter((group) => group.slots.length);
  const dayName =
    date === today
      ? 'Aujourd’hui'
      : date === tomorrow
        ? 'Demain'
        : dateLabel(date, { weekday: 'long' }).replace(/^./, (c) => c.toUpperCase());
  const shortDate = dateLabel(date, { day: 'numeric', month: 'long' });
  const url =
    bookUrl +
    '&date=' +
    date +
    '&partySize=' +
    party +
    (selected ? '&time=' + selected + '&from=preview' : '');
  const changed = preferred && selected && preferred !== selected;
  const title =
    panel === 'party'
      ? 'Nombre de personnes'
      : panel === 'date'
        ? 'Choisir une date'
        : panel === 'times'
          ? 'Choisir un horaire'
          : name;
  return (
    <section id="reservation" className={styles.booking} aria-label="Réserver une table">
      <h2>Réserver une table</h2>
      <div className={styles.bar} data-booking-bar>
        <button type="button" aria-haspopup="dialog" onClick={() => openPanel('party')}>
          <UsersRound />
          <span>
            <small>Convives</small>
            {party} {party === 1 ? 'personne' : 'personnes'}
          </span>
          <ChevronDown />
        </button>
        <button type="button" aria-haspopup="dialog" onClick={() => openPanel('date')}>
          <CalendarDays />
          <span>
            <small>Date</small>
            {dayName} {shortDate}
          </span>
          <ChevronDown />
        </button>
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={!selected}
          onClick={() => openPanel('times')}
        >
          <Clock3 />
          <span aria-live="polite">
            <small>Horaire</small>
            {selected
              ? selected.replace(':', 'h')
              : times === undefined
                ? 'Recherche…'
                : 'Indisponible'}
          </span>
          <ChevronDown />
        </button>
        <div className={styles.action} data-booking-action>
          {times === undefined ? (
            <button type="button" disabled>
              Recherche en cours…
            </button>
          ) : suggestion ? (
            <button type="button" onClick={() => chooseDay(suggestion)}>
              Voir le {dateLabel(suggestion, { day: 'numeric', month: 'long' })}
              <ArrowRight />
            </button>
          ) : times?.length === 0 ? (
            <button type="button" onClick={() => openPanel('date')}>
              Changer de date
              <ArrowRight />
            </button>
          ) : (
            <BookCtaLink
              {...tracking}
              href={url}
              onClick={(event) => {
                if (
                  event.ctrlKey ||
                  event.metaKey ||
                  event.altKey ||
                  event.shiftKey ||
                  !dialog.current?.showModal
                )
                  return;
                event.preventDefault();
                openPanel('form');
              }}
            >
              {selected ? 'Continuer' : 'Voir les disponibilités'}
              <ArrowRight />
            </BookCtaLink>
          )}
        </div>
      </div>
      <div className={styles.notice} aria-live="polite">
        {times === null ? (
          <p>
            Horaires momentanément indisponibles.{' '}
            <button type="button" onClick={refresh}>
              Réessayer
            </button>
          </p>
        ) : times?.length === 0 ? (
          <p>
            Aucun créneau disponible pour {party} {party === 1 ? 'personne' : 'personnes'} le{' '}
            {shortDate}.
          </p>
        ) : changed ? (
          <p>
            {preferred.replace(':', 'h')} est indisponible. Nous vous proposons{' '}
            {selected.replace(':', 'h')}.
          </p>
        ) : null}
      </div>

      <dialog
        ref={dialog}
        className={styles.picker}
        data-form={panel === 'form'}
        aria-labelledby="picker-title"
        onClick={(e) => {
          if (e.target === e.currentTarget && panel !== 'form') dialog.current?.close();
        }}
        onClose={() => setPanel(undefined)}
      >
        <header className={styles.panelHeader}>
          <h3 id="picker-title">{title}</h3>
          <button type="button" aria-label="Fermer" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </header>
        {panel === 'party' && (
          <div className={styles.choices}>
            {Array.from({ length: 8 }, (_, i) => i + 1).map((n) => (
              <button
                type="button"
                key={n}
                aria-label={n + (n === 1 ? ' personne' : ' personnes')}
                aria-pressed={party === n}
                onClick={() => {
                  if (n !== party) {
                    setParty(n);
                    refresh();
                  }
                  dialog.current?.close();
                }}
              >
                {n}
              </button>
            ))}
          </div>
        )}
        {panel === 'date' && (
          <div className={styles.calendar}>
            <div className={styles.month}>
              <button
                type="button"
                aria-label="Mois précédent"
                onClick={() => setMonth(previousMonth)}
                disabled={month <= today}
              >
                <ChevronLeft />
              </button>
              <strong aria-live="polite">
                {dateLabel(month, { month: 'long', year: 'numeric' })}
              </strong>
              <button
                type="button"
                aria-label="Mois suivant"
                onClick={() => setMonth(nextMonth)}
                disabled={nextMonth > lastDay}
              >
                <ChevronRight />
              </button>
            </div>
            <div className={styles.grid}>
              {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((day) => (
                <span key={day}>{day}</span>
              ))}
              {Array.from({ length: (new Date(month).getUTCDay() + 6) % 7 }, (_, i) => (
                <span key={'blank' + i} />
              ))}
              {Array.from({ length: monthLength }, (_, i) => {
                const day = addDays(month, i);
                return (
                  <button
                    type="button"
                    key={day}
                    disabled={day < today || day > lastDay || isClosed(day, closures)}
                    aria-label={dateLabel(day, { dateStyle: 'full' })}
                    aria-current={day === today ? 'date' : undefined}
                    aria-pressed={day === date}
                    onClick={() => {
                      chooseDay(day);
                      dialog.current?.close();
                    }}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {panel === 'times' && (
          <div className={styles.services}>
            <p>
              {dayName} {shortDate} · {party} {party === 1 ? 'personne' : 'personnes'}
            </p>
            {groups.map(({ Icon, label, slots }) => (
              <div key={label}>
                <h4>
                  <Icon />
                  {label}
                </h4>
                <div className={styles.choices}>
                  {slots.map((time) => (
                    <button
                      type="button"
                      key={time}
                      aria-pressed={time === selected}
                      onClick={() => {
                        setPreferred(time);
                        dialog.current?.close();
                      }}
                    >
                      {time === selected && <Check />}
                      {time}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {panel === 'form' && (
          <>
            <iframe title={'Réserver chez ' + name} src={url + '&surface=connect'} />
            <a className={styles.fallback} target="_blank" rel="noopener noreferrer" href={url}>
              Ouvrir le formulaire dans un nouvel onglet
            </a>
          </>
        )}
      </dialog>
    </section>
  );
}

import { supabase } from '../../shared/js/supabase-client.js';
import { initToolbar } from '../../Trends/js/toolbar.js';

const mediaTypes = ['book', 'manga', 'anime', 'tvshow', 'movie', 'concert'];
const labels = {
    book: 'Books',
    manga: 'Manga',
    anime: 'Anime',
    tvshow: 'TV Shows',
    movie: 'Movies',
    concert: 'Concerts'
};
const unitLabels = {
    book: 'pages',
    manga: 'chapters',
    anime: 'episodes',
    tvshow: 'episodes',
    movie: 'minutes',
    concert: 'concerts'
};
const colors = {
    book: '#f5c842',
    manga: '#7aaee8',
    anime: '#c084fc',
    tvshow: '#22d3ee',
    movie: '#a0a0a0',
    concert: '#ff7fbf'
};
const monthNames = Array.from({ length: 12 }, (_, index) =>
    new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2024, index, 1))
);
const statusEl = document.getElementById('status-text');
const contentEl = document.getElementById('review-content');
const yearParam = Number(new URLSearchParams(window.location.search).get('year'));
const year = Number.isInteger(yearParam) && yearParam >= 1900 && yearParam <= 9999
    ? yearParam
    : new Date().getFullYear();
let selectedMediaType = 'book';

initToolbar();

function normalizeType(rawType) {
    const type = String(rawType || '').toLowerCase().trim();
    if (type === 'tv show' || type === 'tv_shows' || type === 'tv shows') return 'tvshow';
    if (type === 'books') return 'book';
    if (type === 'movies') return 'movie';
    if (type === 'concerts') return 'concert';
    return mediaTypes.includes(type) ? type : null;
}

function parseLocalDate(value) {
    if (!value) return null;
    const datePart = String(value).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        const [dateYear, month, day] = datePart.split('-').map(Number);
        return new Date(dateYear, month - 1, day, 12);
    }
    return new Date(value);
}

function localDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function calendarDaysBetween(startDate, endDate) {
    const start = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const end = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    return Math.round((end - start) / 86400000);
}

function formatDays(days) {
    if (days === 0) return 'Same day';
    return `${days.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${days === 1 ? 'day' : 'days'}`;
}

function getSeason(monthIndex) {
    if (monthIndex === 11 || monthIndex <= 1) return 'Winter';
    if (monthIndex <= 4) return 'Spring';
    if (monthIndex <= 7) return 'Summer';
    return 'Fall';
}

function formatNumber(value) {
    return Number(value || 0).toLocaleString();
}

function formatUnits(type, value) {
    const units = Number(value || 0);
    const unit = unitLabels[type] || 'units';
    const singular = {
        pages: 'page',
        chapters: 'chapter',
        episodes: 'episode',
        minutes: 'minute',
        concerts: 'concert'
    }[unit] || unit;
    return `${formatNumber(units)} ${units === 1 ? singular : unit}`;
}

function fetchAllRows(queryFactory) {
    const pageSize = 1000;
    const rows = [];

    return (async () => {
        for (let offset = 0; ; offset += pageSize) {
            const { data, error } = await queryFactory().range(offset, offset + pageSize - 1);
            if (error) return { data: null, error };
            rows.push(...(data || []));
            if (!data || data.length < pageSize) return { data: rows, error: null };
        }
    })();
}

function aggregateYear(completedRows, journalRows, mediaTypeFilter) {
    const totalsByType = Object.fromEntries(mediaTypes.map(type => [type, 0]));
    const unitsByType = Object.fromEntries(mediaTypes.map(type => [type, 0]));
    const monthly = Array.from({ length: 12 }, () => ({ entries: 0, completions: 0 }));
    const monthlyUnitsByType = Object.fromEntries(mediaTypes.map(type => [type, Array(12).fill(0)]));
    const seasons = Object.fromEntries(['Winter', 'Spring', 'Summer', 'Fall'].map(season => [season, 0]));
    const activeDays = new Set();
    const activeDaysByType = Object.fromEntries(mediaTypes.map(type => [type, new Set()]));
    const journalEntriesByDay = new Map();
    const unitsByDayByType = new Map();
    const mediaUnitsByDay = new Map();
    const mediaUnitsByMonthByType = Object.fromEntries(mediaTypes.map(type =>
        [type, Array.from({ length: 12 }, () => new Map())]
    ));
    const mediaActivity = new Map();
    const finishedItems = [];
    const completionDurationsByType = Object.fromEntries(mediaTypes.map(type => [type, []]));
    const completedByCreator = new Map();

    for (const row of completedRows) {
        const finishedDate = parseLocalDate(row.date_finished);
        const type = normalizeType(row.lu_media?.media_type);
        if (!finishedDate || Number.isNaN(finishedDate.getTime()) || finishedDate.getFullYear() !== year ||
            !type || (mediaTypeFilter !== 'all' && type !== mediaTypeFilter)) continue;

        totalsByType[type] += 1;
        monthly[finishedDate.getMonth()].completions += 1;
        seasons[getSeason(finishedDate.getMonth())] += 1;

        const creator = String(row.lu_media?.writer || '').trim();
        const creatorGroup = ['book', 'manga'].includes(type)
            ? 'reader'
            : ['anime', 'tvshow', 'movie'].includes(type)
                ? 'watcher'
                : null;
        if (creator && creatorGroup) {
            const creatorKey = `${creatorGroup}:${creator.toLocaleLowerCase()}`;
            const creatorEntry = completedByCreator.get(creatorKey) || {
                name: creator,
                group: creatorGroup,
                count: 0
            };
            creatorEntry.count += 1;
            completedByCreator.set(creatorKey, creatorEntry);
        }

        const item = {
            title: row.lu_media?.title || 'Untitled',
            creator: row.lu_media?.writer || '',
            type,
            date: finishedDate,
            cover: row.lu_media?.cover_art_url || null
        };
        const startedDate = parseLocalDate(row.date_started);
        if (row.date_started && String(row.date_started).slice(0, 10) !== '2000-01-01' &&
            startedDate && !Number.isNaN(startedDate.getTime())) {
            const durationDays = calendarDaysBetween(startedDate, finishedDate);
            if (durationDays >= 0) {
                item.durationDays = durationDays;
                completionDurationsByType[type].push({ ...item, durationDays });
            }
        }
        finishedItems.push(item);
    }

    for (const row of journalRows) {
        const date = new Date(row.date_created);
        const media = row.lu_media_status?.lu_media;
        const type = normalizeType(media?.media_type);
        if (Number.isNaN(date.getTime()) || date.getFullYear() !== year ||
            !type || (mediaTypeFilter !== 'all' && type !== mediaTypeFilter)) continue;

        const units = Number(row.units || 0);
        const monthIndex = date.getMonth();
        const mediaId = row.lu_media_status?.media_id;
        const key = String(mediaId ?? `${media?.title || 'Untitled'}-${type}`);
        const activity = mediaActivity.get(key) || {
            title: media?.title || 'Untitled',
            creator: media?.writer || '',
            type,
            cover: media?.cover_art_url || null,
            entries: 0,
            units: 0
        };

        activity.entries += 1;
        activity.units += units;
        mediaActivity.set(key, activity);
        monthly[monthIndex].entries += 1;
        unitsByType[type] += units;
        const dayKey = localDateKey(date);
        activeDays.add(dayKey);
        activeDaysByType[type].add(dayKey);
        journalEntriesByDay.set(dayKey, (journalEntriesByDay.get(dayKey) || 0) + 1);
        const dayUnits = unitsByDayByType.get(dayKey) || Object.fromEntries(mediaTypes.map(mediaType => [mediaType, 0]));
        dayUnits[type] += units;
        unitsByDayByType.set(dayKey, dayUnits);
        monthlyUnitsByType[type][monthIndex] += units;
        const dayMedia = mediaUnitsByDay.get(dayKey) || new Map();
        const dayMediaUnits = dayMedia.get(key) || Object.fromEntries(mediaTypes.map(mediaType => [mediaType, 0]));
        dayMediaUnits[type] += units;
        dayMedia.set(key, dayMediaUnits);
        mediaUnitsByDay.set(dayKey, dayMedia);
        const monthMedia = mediaUnitsByMonthByType[type][monthIndex];
        monthMedia.set(key, (monthMedia.get(key) || 0) + units);
    }

    finishedItems.sort((a, b) => b.date - a.date);
    const topMedia = [...mediaActivity.values()]
        .sort((a, b) => b.entries - a.entries || b.units - a.units)[0] || null;
    const busiestDay = [...journalEntriesByDay].reduce((best, [date, entries]) =>
        !best || entries > best.entries ? { date, entries } : best, null);
    const averageCompletionDaysByType = mediaTypes
        .filter(type => completionDurationsByType[type].length > 0)
        .map(type => ({
            type,
            count: completionDurationsByType[type].length,
            averageDays: completionDurationsByType[type]
                .reduce((total, item) => total + item.durationDays, 0) / completionDurationsByType[type].length
        }));
    const longestCompletion = mediaTypes
        .flatMap(type => completionDurationsByType[type])
        .sort((a, b) => b.durationDays - a.durationDays)[0] || null;
    const fastestCompletionsByType = mediaTypes
        .filter(type => completionDurationsByType[type].length > 0)
        .map(type => completionDurationsByType[type]
            .sort((a, b) => a.durationDays - b.durationDays)[0]);
    const sortedDays = [...activeDays].sort();
    let longestStreak = null;
    let streakStart = null;
    let previousDay = null;
    let streakLength = 0;
    for (const dayKey of sortedDays) {
        const date = parseLocalDate(dayKey);
        const continues = previousDay && calendarDaysBetween(previousDay, date) === 1;
        if (continues) {
            streakLength += 1;
        } else {
            streakStart = date;
            streakLength = 1;
        }
        if (!longestStreak || streakLength > longestStreak.days) {
            longestStreak = { days: streakLength, start: streakStart, end: date };
        }
        previousDay = date;
    }

    const selectedTypes = mediaTypeFilter === 'all' ? mediaTypes : [mediaTypeFilter];
    const getProgressScore = (entries, unitTotals) => mediaTypeFilter === 'all'
        ? entries
        : unitTotals[mediaTypeFilter];
    const getDayUnits = dayKey => unitsByDayByType.get(dayKey) || Object.fromEntries(mediaTypes.map(type => [type, 0]));
    const peakDayKey = [...unitsByDayByType.keys()]
        .filter(dayKey => getProgressScore(journalEntriesByDay.get(dayKey), getDayUnits(dayKey)) > 0)
        .sort((a, b) =>
            getProgressScore(journalEntriesByDay.get(b), getDayUnits(b)) -
            getProgressScore(journalEntriesByDay.get(a), getDayUnits(a))
        )[0] || null;
    const activeMonthIndexes = monthly
            .map((month, index) => month.entries > 0 &&
                (mediaTypeFilter === 'all' || monthlyUnitsByType[mediaTypeFilter][index] > 0) ? index : -1)
        .filter(index => index >= 0);
    const peakMonthIndex = activeMonthIndexes
        .sort((a, b) =>
            getProgressScore(monthly[b].entries, Object.fromEntries(selectedTypes.map(type => [type, monthlyUnitsByType[type][b]]))) -
            getProgressScore(monthly[a].entries, Object.fromEntries(selectedTypes.map(type => [type, monthlyUnitsByType[type][a]])))
        )[0] ?? null;
    const getTopMediaForUnits = (itemsByMedia, mediaById) => {
        if (mediaTypeFilter === 'all') return null;
        const winner = [...itemsByMedia].sort((a, b) =>
            b[1][mediaTypeFilter] - a[1][mediaTypeFilter]
        )[0];
        return winner && mediaById.has(winner[0])
            ? { ...mediaById.get(winner[0]), unitsByType: winner[1] }
            : null;
    };
    const mediaById = new Map([...mediaActivity].map(([key, item]) => [key, item]));
    const peakDay = peakDayKey ? {
        date: parseLocalDate(peakDayKey),
        unitsByType: getDayUnits(peakDayKey),
        entries: journalEntriesByDay.get(peakDayKey),
        topMedia: getTopMediaForUnits(mediaUnitsByDay.get(peakDayKey), mediaById)
    } : null;
    const peakMonth = peakMonthIndex !== null ? {
        monthIndex: peakMonthIndex,
        unitsByType: Object.fromEntries(selectedTypes.map(type => [type, monthlyUnitsByType[type][peakMonthIndex]])),
        entries: monthly[peakMonthIndex].entries,
        topMedia: getTopMediaForUnits(new Map(selectedTypes.flatMap(type =>
            [...mediaUnitsByMonthByType[type][peakMonthIndex]].map(([key, units]) => [
                key,
                Object.fromEntries(selectedTypes.map(selectedType => [
                    selectedType,
                    selectedType === type ? units : mediaUnitsByMonthByType[selectedType][peakMonthIndex].get(key) || 0
                ]))
            ])
        )), mediaById)
    } : null;
    const topReader = [...completedByCreator.values()]
        .filter(item => item.group === 'reader')
        .sort((a, b) => b.count - a.count)[0] || null;
    const topWatcher = [...completedByCreator.values()]
        .filter(item => item.group === 'watcher')
        .sort((a, b) => b.count - a.count)[0] || null;

    return {
        totalsByType,
        unitsByType,
        monthly,
        monthlyUnitsByType,
        seasons,
        activeDays: activeDays.size,
        journalEntries: journalEntriesByDay.size
            ? [...journalEntriesByDay.values()].reduce((sum, entries) => sum + entries, 0)
            : 0,
        activeDaysByType: Object.fromEntries(mediaTypes.map(type => [type, activeDaysByType[type].size])),
        averageUnitsPerCalendarDay: mediaTypeFilter !== 'all'
            ? unitsByType[mediaTypeFilter] /
                ((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000)
            : null,
        topMedia,
        busiestDay,
        longestStreak,
        peakDay,
        peakMonth,
        topReader,
        topWatcher,
        averageCompletionDaysByType,
        longestCompletion,
        fastestCompletionsByType,
        finishedItems
    };
}

function addStat(container, value, label) {
    const stat = document.createElement('div');
    stat.className = 'review-stat';
    const strong = document.createElement('strong');
    strong.textContent = value;
    const caption = document.createElement('span');
    caption.textContent = label;
    stat.append(strong, caption);
    container.append(stat);
}

function renderBars(container, rows) {
    container.replaceChildren();
    for (const row of rows) {
        const item = document.createElement('div');
        item.className = row.className || '';
        const top = document.createElement('div');
        top.className = row.topClass || 'review-bar__top';
        const label = document.createElement('span');
        label.textContent = row.label;
        const value = document.createElement('span');
        value.textContent = row.value;
        top.append(label, value);

        const track = document.createElement('div');
        track.className = 'review-track';
        const fill = document.createElement('span');
        fill.style.width = `${row.percent}%`;
        fill.style.setProperty('--bar-color', row.color || 'var(--accent)');
        track.append(fill);
        item.append(top, track);

        if (row.detail) {
            const detail = document.createElement('div');
            detail.className = 'review-month__details';
            detail.textContent = row.detail;
            item.append(detail);
        }
        container.append(item);
    }
}

function renderFeature(container, media) {
    container.replaceChildren();
    if (!media) {
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'No journal entries to spotlight this year. Log progress as you go and your standout media will appear here.';
        container.append(empty);
        return;
    }

    const feature = document.createElement('div');
    feature.className = 'review-feature';
    const artwork = document.createElement('div');
    artwork.className = 'review-feature__art';
    if (media.cover) {
        const image = document.createElement('img');
        image.src = media.cover;
        image.alt = `${media.title} cover`;
        image.addEventListener('error', () => {
            artwork.textContent = 'No cover';
        }, { once: true });
        artwork.append(image);
    } else {
        artwork.textContent = 'No cover';
    }

    const copy = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'review-feature__title';
    title.textContent = media.title;
    const meta = document.createElement('p');
    meta.className = 'review-feature__meta';
    meta.textContent = [
        media.creator,
        labels[media.type],
        `${media.entries} journal ${media.entries === 1 ? 'entry' : 'entries'}`,
        formatUnits(media.type, media.units)
    ].filter(Boolean).join(' · ');
    copy.append(title, meta);
    feature.append(artwork, copy);
    container.append(feature);
}

function renderInsight(container, label, value, detail = '') {
    const insight = document.createElement('div');
    insight.className = 'review-insight';
    const heading = document.createElement('span');
    heading.className = 'review-insight__label';
    heading.textContent = label;
    const result = document.createElement('strong');
    result.className = 'review-insight__value';
    result.textContent = value;
    insight.append(heading, result);
    if (detail) {
        const note = document.createElement('span');
        note.className = 'review-insight__detail';
        note.textContent = detail;
        insight.append(note);
    }
    container.append(insight);
}

function renderCompletionRhythm(summary) {
    const monthRows = summary.monthly
        .map((month, index) => ({ month, index }))
        .filter(item => item.month.completions > 0);
    const monthsEl = document.getElementById('completion-by-month');
    if (!monthRows.length) {
        monthsEl.replaceChildren();
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = `No media completed in ${year}.`;
        monthsEl.append(empty);
    } else {
        const max = Math.max(...monthRows.map(item => item.month.completions));
        renderBars(monthsEl, monthRows.map(({ month, index }) => ({
            label: monthNames[index],
            value: `${month.completions} ${month.completions === 1 ? 'completion' : 'completions'}`,
            percent: Math.round(month.completions / max * 100),
            color: 'var(--accent)'
        })));
    }

    const seasonRows = Object.entries(summary.seasons)
        .filter(([, count]) => count > 0)
        .map(([season, count]) => ({ season, count }));
    const seasonsEl = document.getElementById('completion-by-season');
    if (!seasonRows.length) {
        seasonsEl.replaceChildren();
        return;
    }
    const seasonMax = Math.max(...seasonRows.map(item => item.count));
    renderBars(seasonsEl, seasonRows.map(({ season, count }) => ({
        label: season,
        value: `${count} ${count === 1 ? 'completion' : 'completions'}`,
        percent: Math.round(count / seasonMax * 100),
        color: 'var(--accent)'
    })));
}

function renderYearlyHighlights(summary) {
    const peaks = document.getElementById('progress-peaks');
    peaks.replaceChildren();
    if (summary.peakDay) {
        const topMedia = summary.peakDay.topMedia;
        const detail = selectedMediaType === 'all'
            ? mediaTypes
                .filter(type => summary.peakDay.unitsByType[type] !== 0)
                .map(type => formatUnits(type, summary.peakDay.unitsByType[type]))
                .join(' · ')
            : topMedia
                ? `${topMedia.title} · ${formatUnits(selectedMediaType, topMedia.unitsByType[selectedMediaType])}`
                : '';
        renderInsight(
            peaks,
            selectedMediaType === 'all'
                ? 'Busiest day'
                : `Most ${unitLabels[selectedMediaType]} logged in one day`,
            selectedMediaType === 'all'
                ? `${summary.peakDay.entries} journal entries`
                : formatUnits(selectedMediaType, summary.peakDay.unitsByType[selectedMediaType]),
            [detail, summary.peakDay.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })]
                .filter(Boolean).join(' · ')
        );
    }
    if (summary.peakMonth) {
        const topMedia = summary.peakMonth.topMedia;
        const detail = selectedMediaType === 'all'
            ? mediaTypes
                .filter(type => summary.peakMonth.unitsByType[type] !== 0)
                .map(type => formatUnits(type, summary.peakMonth.unitsByType[type]))
                .join(' · ')
            : topMedia
                ? `${topMedia.title} · ${formatUnits(selectedMediaType, topMedia.unitsByType[selectedMediaType])}`
                : '';
        renderInsight(
            peaks,
            selectedMediaType === 'all'
                ? 'Busiest month'
                : `Most ${unitLabels[selectedMediaType]} logged in one month`,
            selectedMediaType === 'all'
                ? `${monthNames[summary.peakMonth.monthIndex]} · ${summary.peakMonth.entries} journal entries`
                : `${monthNames[summary.peakMonth.monthIndex]} · ${formatUnits(selectedMediaType, summary.peakMonth.unitsByType[selectedMediaType])}`,
            detail
        );
    }
    if (!peaks.childElementCount) {
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'No positive net unit totals were logged for a day or month this year.';
        peaks.append(empty);
    }

    const people = document.getElementById('creator-insights');
    people.replaceChildren();
    if (summary.topReader) {
        renderInsight(people, 'Most-read writer', summary.topReader.name,
            `${summary.topReader.count} completed ${summary.topReader.count === 1 ? 'book or manga' : 'books or manga'}`);
    }
    if (summary.topWatcher) {
        renderInsight(people, 'Most-watched creator', summary.topWatcher.name,
            `${summary.topWatcher.count} completed screen ${summary.topWatcher.count === 1 ? 'title' : 'titles'}`);
    }
    if (!people.childElementCount) {
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'Add writer details to completed media to reveal these patterns.';
        people.append(empty);
    }

}

function renderFinishedList(container, items) {
    container.replaceChildren();
    const displayedItems = items.slice(0, 6);
    if (!displayedItems.length) {
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'Nothing marked finished this year yet. Your next completed title will show up here.';
        container.append(empty);
        return;
    }

    for (const item of displayedItems) {
        const row = document.createElement('li');
        const artwork = document.createElement('div');
        artwork.className = 'review-feature__art';
        if (item.cover) {
            const image = document.createElement('img');
            image.src = item.cover;
            image.alt = `${item.title} cover`;
            image.addEventListener('error', () => {
                artwork.textContent = 'No cover';
            }, { once: true });
            artwork.append(image);
        } else {
            artwork.textContent = 'No cover';
        }

        const copy = document.createElement('div');
        const title = document.createElement('h3');
        title.className = 'review-feature__title';
        title.textContent = item.title;
        const meta = document.createElement('p');
        meta.className = 'review-feature__meta';
        meta.textContent = [item.creator, labels[item.type]].filter(Boolean).join(' · ');
        copy.append(title, meta);

        const date = document.createElement('span');
        date.className = 'review-list__date';
        date.textContent = item.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        row.append(artwork, copy, date);
        container.append(row);
    }
}

function renderCompletionInsights(summary) {
    const averageContainer = document.getElementById('completion-averages');
    const averages = summary.averageCompletionDaysByType;
    if (!averages.length) {
        averageContainer.innerHTML = '';
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'No tracked start dates are available for this year’s completions. Quick-completes and missing start dates are excluded.';
        averageContainer.append(empty);
    } else {
        const maxAverage = Math.max(...averages.map(item => item.averageDays), 0.1);
        renderBars(averageContainer, averages
            .sort((a, b) => b.averageDays - a.averageDays)
            .map(item => ({
                label: labels[item.type],
                value: `${formatDays(item.averageDays)} avg · ${item.count} ${item.count === 1 ? 'title' : 'titles'}`,
                percent: Math.max(item.averageDays > 0 ? 4 : 0, Math.round(item.averageDays / maxAverage * 100)),
                color: colors[item.type]
            })));
    }

    const longestContainer = document.getElementById('longest-completion');
    longestContainer.replaceChildren();
    if (!summary.longestCompletion) {
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'No reliable tracked start-to-finish dates to compare yet.';
        longestContainer.append(empty);
        return;
    }

    const item = summary.longestCompletion;
    const feature = document.createElement('div');
    feature.className = 'review-feature';
    const artwork = document.createElement('div');
    artwork.className = 'review-feature__art';
    if (item.cover) {
        const image = document.createElement('img');
        image.src = item.cover;
        image.alt = `${item.title} cover`;
        image.addEventListener('error', () => {
            artwork.textContent = 'No cover';
        }, { once: true });
        artwork.append(image);
    } else {
        artwork.textContent = 'No cover';
    }

    const copy = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'review-feature__title';
    title.textContent = item.title;
    const meta = document.createElement('p');
    meta.className = 'review-feature__meta';
    meta.textContent = [
        item.creator,
        labels[item.type],
        `${formatDays(item.durationDays)} from tracked start to finish`
    ].filter(Boolean).join(' · ');
    copy.append(title, meta);
    feature.append(artwork, copy);
    longestContainer.append(feature);
}

function renderSummary(summary) {
    const isAllTypes = selectedMediaType === 'all';
    const mediaLabel = isAllTypes ? 'media' : labels[selectedMediaType];
    document.getElementById('back-to-trends').href = `index.html?year=${year}`;
    document.getElementById('finished-count').textContent = formatNumber(summary.finishedItems.length);
    document.getElementById('finished-label').textContent = `${mediaLabel} finished`;
    const title = document.getElementById('review-title');
    title.textContent = isAllTypes
        ? `${year}, wrapped.`
        : `${labels[selectedMediaType]} · ${year}, wrapped.`;
    document.getElementById('review-panel').setAttribute('aria-labelledby', `tab-${selectedMediaType}`);
    document.getElementById('media-mix-card').hidden = !isAllTypes;
    document.getElementById('average-completion-heading').textContent = isAllTypes
        ? 'Average time to finish · by type'
        : `Average time to finish · ${mediaLabel.toLowerCase()}`;
    document.getElementById('fastest-completion-heading').textContent = isAllTypes
        ? 'Fastest tracked finish · by type'
        : `Fastest tracked finish · ${mediaLabel.toLowerCase()}`;
    document.getElementById('activity-month-heading').textContent = isAllTypes
        ? 'Journal activity by month'
        : `${unitLabels[selectedMediaType].charAt(0).toUpperCase()}${unitLabels[selectedMediaType].slice(1)} logged by month`;

    const hasActivity = summary.finishedItems.length > 0 || summary.activeDays > 0;
    const intro = !hasActivity
        ? `No progress entries or finished media were recorded in ${year}.`
        : summary.finishedItems.length && summary.activeDays
        ? `From ${summary.activeDays.toLocaleString()} active ${summary.activeDays === 1 ? 'day' : 'days'} to the stories and screens that filled them, here's your media year at a glance.`
        : summary.finishedItems.length
        ? `You finished ${summary.finishedItems.length.toLocaleString()} ${summary.finishedItems.length === 1 ? 'title' : 'titles'} in ${year}. Here's a look at what made the year yours.`
        : `You logged progress on ${summary.activeDays.toLocaleString()} active ${summary.activeDays === 1 ? 'day' : 'days'}. Here's a snapshot of the media that filled your year.`;
    document.getElementById('review-intro').textContent = intro;

    const stats = document.getElementById('review-stats');
    stats.replaceChildren();
    addStat(stats, isAllTypes
        ? formatNumber(summary.journalEntries)
        : formatUnits(selectedMediaType, summary.unitsByType[selectedMediaType]),
    isAllTypes ? 'journal entries' : `${unitLabels[selectedMediaType]} logged`);
    addStat(stats, formatNumber(summary.activeDays), 'active days');
    addStat(stats, summary.peakMonth === null ? '—' : monthNames[summary.peakMonth.monthIndex],
        isAllTypes ? 'most journal entries in a month' : `most ${unitLabels[selectedMediaType]} logged in a month`);
    addStat(stats, isAllTypes
        ? 'See breakdown'
        : summary.averageUnitsPerCalendarDay === null
        ? '—'
        : formatUnits(selectedMediaType, summary.averageUnitsPerCalendarDay),
    isAllTypes ? 'progress units by type' : `${unitLabels[selectedMediaType]} per calendar day`);
    const peakDayDate = summary.peakDay
        ? summary.peakDay.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : null;
    const peakDayDetail = summary.peakDay
        ? isAllTypes
            ? mediaTypes
                .filter(type => summary.peakDay.unitsByType[type] !== 0)
                .map(type => formatUnits(type, summary.peakDay.unitsByType[type]))
                .join(' · ') || `${summary.peakDay.entries} journal ${summary.peakDay.entries === 1 ? 'entry' : 'entries'} · no units logged`
            : formatUnits(selectedMediaType, summary.peakDay.unitsByType[selectedMediaType])
        : null;
    addStat(stats, peakDayDetail || '—', peakDayDate
        ? isAllTypes
            ? `units by type · ${peakDayDate} (most journal entries)`
            : `${peakDayDate} · highest ${unitLabels[selectedMediaType]} day`
        : 'no units logged');
    addStat(stats, summary.longestStreak ? `${summary.longestStreak.days} ${summary.longestStreak.days === 1 ? 'day' : 'days'}` : '—',
        summary.longestStreak
            ? `longest streak · ${summary.longestStreak.start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}–${summary.longestStreak.end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
            : 'longest daily streak');

    const typeSource = summary.totalsByType;
    const typeTotal = Object.values(typeSource).reduce((total, count) => total + count, 0);
    const typeRows = mediaTypes
        .filter(type => typeSource[type] > 0 || summary.unitsByType[type] !== 0)
        .sort((a, b) => typeSource[b] - typeSource[a] || summary.unitsByType[b] - summary.unitsByType[a])
        .map(type => ({
            label: labels[type],
            value: `${typeSource[type]} ${typeSource[type] === 1 ? 'completion' : 'completions'}`,
            percent: typeTotal ? Math.round(typeSource[type] / typeTotal * 100) : 0,
            detail: `${formatUnits(type, summary.unitsByType[type])} logged · ${summary.activeDaysByType[type] ? formatUnits(type, summary.unitsByType[type] / summary.activeDaysByType[type]) : '—'} per active day`,
            color: colors[type]
        }));
    const typeBreakdown = document.getElementById('type-breakdown');
    if (typeRows.length) {
        renderBars(typeBreakdown, typeRows);
    } else {
        typeBreakdown.innerHTML = '';
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = `No media completed in ${year}.`;
        typeBreakdown.append(empty);
    }
    document.getElementById('mix-heading').textContent = 'Completions by type';

    const maxMonthlyActivity = Math.max(1, ...summary.monthly.map((month, index) => isAllTypes
        ? month.entries
        : summary.monthlyUnitsByType[selectedMediaType][index]));
    const monthRows = summary.monthly.map((month, index) => ({
        label: monthNames[index].slice(0, 3),
        value: isAllTypes
            ? `${month.entries} journal ${month.entries === 1 ? 'entry' : 'entries'}`
            : formatUnits(selectedMediaType, summary.monthlyUnitsByType[selectedMediaType][index]),
        detail: isAllTypes
            ? `${month.completions} completed · ${mediaTypes.filter(type => summary.monthlyUnitsByType[type][index] !== 0)
                .map(type => formatUnits(type, summary.monthlyUnitsByType[type][index])).join(' · ') || 'no units logged'}`
            : `${month.entries} journal ${month.entries === 1 ? 'entry' : 'entries'} · ${month.completions} completed`,
        percent: Math.max(0, Math.round((isAllTypes
            ? month.entries
            : summary.monthlyUnitsByType[selectedMediaType][index]) / maxMonthlyActivity * 100)),
        color: 'var(--accent)'
    }));
    renderBars(document.getElementById('month-breakdown'), monthRows);
    renderFeature(document.getElementById('top-media'), summary.topMedia);
    renderYearlyHighlights(summary);
    renderCompletionRhythm(summary);
    renderCompletionInsights(summary);
    const fastestContainer = document.getElementById('fastest-completions');
    if (summary.fastestCompletionsByType.length) {
        renderBars(fastestContainer, summary.fastestCompletionsByType.map((item, index, items) => ({
            label: `${isAllTypes ? `${labels[item.type]} · ` : ''}${item.title}`,
            value: formatDays(item.durationDays),
            detail: `${item.creator ? `${item.creator} · ` : ''}finished ${item.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
            percent: items.length === 1 ? 100 : Math.max(8, Math.round((1 - item.durationDays / Math.max(...items.map(entry => entry.durationDays), 1)) * 100)),
            color: colors[item.type]
        })));
    } else {
        fastestContainer.replaceChildren();
        const empty = document.createElement('p');
        empty.className = 'review-empty';
        empty.textContent = 'No reliable tracked start-to-finish dates are available yet.';
        fastestContainer.append(empty);
    }
    renderFinishedList(document.getElementById('finished-list'), summary.finishedItems);

    statusEl.hidden = true;
    contentEl.hidden = false;
}

function setupMediaTabs(completedRows, journalRows) {
    const tabsEl = document.getElementById('media-tabs');
    const tabTypes = [...mediaTypes, 'all'];
    const tabs = tabTypes.map(type => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'review-tab';
        button.id = `tab-${type}`;
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-controls', 'review-panel');
        button.setAttribute('aria-selected', String(type === selectedMediaType));
        button.tabIndex = type === selectedMediaType ? 0 : -1;
        button.textContent = type === 'all' ? 'All' : labels[type];
        button.addEventListener('click', () => selectMediaTab(type));
        tabsEl.append(button);
        return button;
    });

    function selectMediaTab(type, moveFocus = false) {
        selectedMediaType = type;
        for (const tab of tabs) {
            const selected = tab.id === `tab-${type}`;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            if (selected && moveFocus) tab.focus();
        }
        renderSummary(aggregateYear(completedRows, journalRows, selectedMediaType));
    }

    tabsEl.addEventListener('keydown', event => {
        const currentIndex = tabs.findIndex(tab => tab === document.activeElement);
        if (currentIndex < 0) return;

        let nextIndex = currentIndex;
        if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        else return;

        event.preventDefault();
        selectMediaTab(tabTypes[nextIndex], true);
    });
}

async function loadYearInReview() {
    const authResult = await supabase.auth.getUser();
    if (authResult.error) {
        statusEl.textContent = `Could not verify your session: ${authResult.error.message}`;
        return;
    }
    if (!authResult.data.user) {
        statusEl.textContent = 'Please sign in to ShelfStack to view your year in media.';
        return;
    }

    const start = new Date(year, 0, 1).toISOString();
    const end = new Date(year + 1, 0, 1).toISOString();
    const [completedResult, journalResult] = await Promise.all([
        fetchAllRows(() => supabase
            .from('lu_media_status')
            .select('id,media_id,date_started,date_finished,date_updated,lu_media(title,writer,media_type,cover_art_url)')
            .eq('user_id', authResult.data.user.id)
            .eq('status', 'completed')
            .order('id', { ascending: true })),
        fetchAllRows(() => supabase
            .from('lu_journal_entry')
            .select('id,units,date_created,lu_media_status!inner(media_id,user_id,lu_media!inner(title,writer,media_type,cover_art_url))')
            .eq('lu_media_status.user_id', authResult.data.user.id)
            .gte('date_created', start)
            .lt('date_created', end)
            .order('id', { ascending: true }))
    ]);

    if (completedResult.error || journalResult.error) {
        const error = completedResult.error || journalResult.error;
        statusEl.textContent = `Could not load your year in media: ${error.message}`;
        return;
    }

    setupMediaTabs(completedResult.data || [], journalResult.data || []);
    renderSummary(aggregateYear(completedResult.data || [], journalResult.data || [], selectedMediaType));
}

loadYearInReview();

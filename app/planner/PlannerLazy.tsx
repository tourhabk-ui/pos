'use client';

import dynamic from 'next/dynamic';

/**
 * Планер отдельным файлом (01.01). Страница показывает гостю экран входа, а
 * планеру — только вошедшему (14.11), но скрипты обоих лежали в одном файле, и
 * гость качал около 140 КБ планера, которого не видел.
 */
export const PlannerLazy = dynamic(() => import('./_PlannerClient').then((m) => m.PlannerClient));

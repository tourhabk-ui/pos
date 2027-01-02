// @vitest-environment node
/**
 * Рука, которая берёт issues в работу, называет свою модель вслух
 * (решение владельца 06.09).
 *
 * До этого дня ни `claude.yml`, ни `issue-triage.yml` модель не задавали:
 * action брал СВОЮ по умолчанию, и какая именно голова разбирала тикет,
 * из репозитория выяснить было нельзя. Это ровно третье состояние §4.0 в
 * запрещённом виде: «не знаю» выдавалось за «всё в порядке» — раны шли
 * зелёными, а чем они считали, не знал никто.
 *
 * Значение — решение владельца, а не деталь реализации. Меняется вместе с
 * этим сторожем одним коммитом: замороженная строка тем и полезна, что
 * молчаливый дрейф ключа/модели краснит сборку.
 *
 * Ключ отдельно: обе руки считают на раннере GitHub, значит платит секрет
 * репозитория (§8, таблица двух ключей). Переменная приложения Timeweb сюда
 * не относится — путать их уже стоило вечера.
 *
 * С 13.10 руки считают ключом Console из репозиторного секрета
 * `ANTHROPIC_API_KEY` (вход `anthropic_api_key`), деньги — с КУПЛЕННОГО
 * баланса Console: решение владельца «я пополню лучше баланс», после того
 * как выпуск токена подписки с компьютера упёрся в гео-блок claude.ai.
 * Вечером 12.10 руки на несколько часов переводились на токен подписки
 * (#2413) — путь верный по документации, но недоступный владельцу.
 *
 * Причина месячного простоя найдена в документации Anthropic, а не в
 * ключе: 238 $ на счету — месячные кредиты плана Max, которые по странице
 * api-credits-for-subscribers покрывают API, Agent SDK и playground, но НЕ
 * Claude Code; купленного баланса было 0. Проба 22 (12.10) показала, по
 * чему сервер узнаёт Claude Code: бета-заголовок `claude-code-20250219` ИЛИ
 * user-agent `claude-cli` — по одному достаточно. Купленные кредиты
 * закрывают именно эту дыру: Claude Code списывает с них, обычные запросы —
 * с месячных. До пополнения отказ руки — тот же 400 «credit balance is too
 * low», и читать его надо как «не пополнено», а не «ключ сломан».
 *
 * История, чтобы не ходить по кругу (#2396): `ANTHROPIC_API_KEY` с 09.09
 * отвечал 401 «API key is invalid» (каждая замена до 08.10 включительно);
 * `CLAUDE_CODE_OAUTH_TOKEN` образца 10.09 отвечал ошибками организации
 * Console — 400 «Credit balance is too low» (13.09–04.10), затем «not scoped
 * to a workspace» (11–12.10). Второй источник авторизации рядом не держим:
 * отказ должен читаться как «ключ», а не «какой из двух»; к тому же по
 * docs/authentication ключ СТАРШЕ токена и в режиме -p побеждает всегда.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

const HANDS = [
  '.github/workflows/claude.yml',
  '.github/workflows/issue-triage.yml',
  '.github/workflows/weekly-chronicle.yml',
  // Свипер — та же рука на том же экшене и том же ключе; до 12.10 он
  // держался здесь только сторожем цены (agent-run-cost-guard), а ключ у
  // него никто не проверял.
  '.github/workflows/ci-sweeper.yml',
] as const;

/**
 * События, которые claude-code-action понимает
 * (`src/github/context.ts`, замер по исходнику 06.09). `push` в списке НЕТ.
 */
const SUPPORTED_EVENTS = [
  'issues', 'issue_comment', 'pull_request', 'pull_request_review',
  'pull_request_review_comment', 'workflow_dispatch', 'repository_dispatch',
  'schedule', 'workflow_run',
] as const;

/**
 * Замороженное решение владельца. Меняется вместе с этим файлом.
 *
 * 06.09, вечер: Fable 5.1 → Opus 5 по разбору расходов. Цифра, на которой
 * принято решение: два прогона руки за сутки стоили $11.2, то есть ~$5.6 за
 * штуку — Fable вдвое дороже по обоим концам ($10/$50 против $5/$25).
 * Утреннее решение «модель должна быть fable 5.1» отменено тем же владельцем
 * в тот же день; записано так, чтобы через месяц не спорить, какое из двух
 * было последним.
 */
const PINNED = 'claude-opus-5-5';
/**
 * 07.11: Opus 5 → Opus 5.5 по разбору расхода (карт-бланш владельца на
 * удешевление агентов). Opus 5.5 новее и на 20% дешевле: $4/$20 за млн против
 * $5/$25 (lib/ai/providers.ts). Слаг OpenRouter пишется с точкой, прямой путь
 * Anthropic — с дефисом, поэтому имён два.
 */
const PINNED_OPENROUTER = 'anthropic/claude-opus-5.5';

/**
 * 11.12 (слово владельца «делай грок», «грок 4.7»): третий провайдер рук —
 * AGENTS_PROVIDER=xai, модель `grok-4.7` (точный id из GET api.x.ai/v1/models и
 * docs.x.ai/docs/models). Claude Code идёт на api.x.ai через переходник
 * scripts/xai-anthropic-shim.mjs на 127.0.0.1:8787, ключ — секрет XAI_API_KEY.
 * По умолчанию руки по-прежнему на Anthropic; xai включается переменной.
 */
/**
 * 02.01 («ты главный сам решай»): запасной xAI — Grok 5 beta,
 * id из https://docs.grok.com/developers/grok-5-beta.
 * Основным остаётся Claude по подписке; если Grok 5 занят или недоступен,
 * Claude Code переходит на grok-4.7.
 */
const PINNED_XAI = 'grok-5-beta';
/**
 * 01.01: снижение расхода xAI. grok-4.3 — из каталога xAI (GET api.x.ai/v1/models,
 * прогон xai-claude-path-probe 48836552646) и docs.x.ai/developers/pricing:
 * $1.25 / $0.20 (кэш) / $2.50 за млн против $2 / $0.50 / $6 у grok-4.7.
 * Лёгкие роли и основная модель разметки идут на ней; код пишет grok-4.7.
 */
const PINNED_XAI_LIGHT = 'grok-4.3';
/**
 * 02.01 (слово владельца «у нас подписка почему мы пишем grok?»): четвёртый
 * провайдер — AGENTS_PROVIDER=subscription. Токен подписки Claude из секрета
 * CLAUDE_CODE_OAUTH_TOKEN (вход claude_code_oauth_token), ключ API пуст, адрес
 * API пуст (умолчание Anthropic), переходника нет. Модели — текущие Claude,
 * id сверены с platform.claude.com/docs/en/models/overview и с Claude Code
 * 2.1.358, который ставит пин экшена. Код пишет Opus 5.6; свипер и летописец —
 * Sonnet 5.6; разметка — Haiku 5.5. Подагенты poisk и razbor-vyvoda (model:
 * sonnet) идут на Sonnet 5.6.
 */
const PINNED_SUB: Record<string, string> = {
  '.github/workflows/claude.yml': 'claude-opus-5-6',
  '.github/workflows/issue-triage.yml': 'claude-haiku-5-5',
  '.github/workflows/weekly-chronicle.yml': 'claude-sonnet-5-6',
  '.github/workflows/ci-sweeper.yml': 'claude-sonnet-5-6',
};
const SUB_ROLES = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6' } as const;
const CHEAPER_XAI_HANDS: readonly string[] = [
  '.github/workflows/claude.yml',
  '.github/workflows/issue-triage.yml',
  '.github/workflows/ci-sweeper.yml',
];

describe('модель руки задана явно', () => {
  for (const wf of HANDS) {
    const src = readFileSync(join(process.cwd(), wf), 'utf-8');

    it(`${wf} — модель в claude_args, а не по умолчанию action`, () => {
      const xaiMain = wf === '.github/workflows/issue-triage.yml' || wf === '.github/workflows/ci-sweeper.yml' ? PINNED_XAI_LIGHT : PINNED_XAI;
      // С 03.11 модель выбирается переключателем провайдера (AGENTS_PROVIDER).
      // С 10.12 (слово владельца «переключи на antropic») по умолчанию —
      // Anthropic, `claude-opus-5-5`; при AGENTS_PROVIDER=openrouter — та же
      // голова `anthropic/claude-opus-5.5`. Строка замороженная целиком.
      expect(src).toContain(
        `--model \${{ vars.AGENTS_PROVIDER == 'subscription' && '${PINNED_SUB[wf]}' || vars.AGENTS_PROVIDER == 'openrouter' && '${PINNED_OPENROUTER}' || vars.AGENTS_PROVIDER == 'xai' && '${xaiMain}' || '${PINNED}' }}`,
      );
    });

    it(`${wf} — считает ключом Console из секрета раннера, не переменной прода`, () => {
      // Ключ — секрет раннера. С 10.12 по умолчанию Console (ANTHROPIC_API_KEY):
      // OpenRouter отвечал 401 «User not found», слово владельца «переключи на
      // antropic». При AGENTS_PROVIDER=openrouter — OPENROUTER_API_KEY, как
      // было с 03.11. Адрес API переключается тем же условием.
      expect(src).toContain(
        "anthropic_api_key: ${{ vars.AGENTS_PROVIDER != 'subscription' && (vars.AGENTS_PROVIDER == 'openrouter' && secrets.OPENROUTER_API_KEY || vars.AGENTS_PROVIDER == 'xai' && (secrets.XAI_API_KEY || 'XAI_API_KEY-не-задан') || secrets.ANTHROPIC_API_KEY) || '' }}",
      );
      expect(src).toContain(
        "ANTHROPIC_BASE_URL: ${{ vars.AGENTS_PROVIDER != 'subscription' && (vars.AGENTS_PROVIDER == 'openrouter' && 'https://openrouter.ai/api' || vars.AGENTS_PROVIDER == 'xai' && 'http://127.0.0.1:8787' || 'https://api.anthropic.com') || '' }}",
      );
    });

    it(`${wf} — при AGENTS_PROVIDER=xai роли моделей закреплены явно`, () => {
      // Иначе Claude Code пошёл бы на api.x.ai с именем claude-haiku-… /
      // claude-sonnet-… и получил бы 404 на первом же служебном запросе.
      for (const v of ['ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL']) {
        const light = v === 'ANTHROPIC_DEFAULT_HAIKU_MODEL' || v === 'CLAUDE_CODE_SUBAGENT_MODEL';
        const expected = (light && CHEAPER_XAI_HANDS.includes(wf)) || wf === '.github/workflows/ci-sweeper.yml' ? PINNED_XAI_LIGHT : PINNED_XAI;
        expect(src).toMatch(new RegExp(`${v}: \\$\\{\\{[^}]*AGENTS_PROVIDER == 'xai' && '${expected}'`));
      }
    });

    it(`${wf} — принудительная модель подагентов только при xai там, где она удешевлена`, () => {
      const force = "CLAUDE_CODE_SUBAGENT_MODEL_FORCE: ${{ vars.AGENTS_PROVIDER == 'xai' && '1' || '' }}";
      if (CHEAPER_XAI_HANDS.includes(wf)) expect(src).toContain(force);
      else expect(src).not.toContain('CLAUDE_CODE_SUBAGENT_MODEL_FORCE');
    });

    it(`${wf} — переходник xAI берётся из main отдельной выборкой и запускается именно оттуда`, () => {
      // Ключ xAI идёт через переходник насквозь, поэтому его код не может
      // приходить из ветки PR. Судится разбором шагов, а не текстом: выборка —
      // actions/checkout с ref: main, одним файлом, в отдельный путь, без
      // токена; запуск — из этого пути и позже выборки; до руки; обе — только
      // при xai; из рабочей копии переходник не запускает ни один шаг.
      type St = { name?: string; uses?: string; if?: string; run?: string; id?: string; with?: Record<string, unknown> };
      const SHIM = 'scripts/xai-anthropic-shim.mjs';
      const jobs = (load(src) as { jobs: Record<string, { steps: St[] }> }).jobs;
      // Работа руки — та, что выбирает переходник; шаги считаются в ней одной.
      const all = (Object.values(jobs).find((j) => j.steps.some((st) => st.with?.['sparse-checkout'] === SHIM)) ?? { steps: [] as St[] }).steps;
      const checkoutAt = all.findIndex((st) => st.with?.['sparse-checkout'] === SHIM && st.with?.path === '.xai-shim');
      expect(checkoutAt, 'нет отдельной выборки переходника').toBeGreaterThanOrEqual(0);
      const co = all[checkoutAt];
      expect(co.uses ?? '').toMatch(/^actions\/checkout@/);
      expect(co.with).toMatchObject({ ref: 'main', path: '.xai-shim', 'fetch-depth': 1, 'persist-credentials': false });
      expect(co.with?.repository, 'выборка из чужого репозитория').toBeUndefined();
      expect(co.if ?? '').toMatch(/(^|&& )vars\.AGENTS_PROVIDER == 'xai'$/);

      const runAts = all.flatMap((st, i) => (/node \.xai-shim\/scripts\/xai-anthropic-shim\.mjs/.test(st.run ?? '') ? [i] : []));
      expect(runAts.length, 'переходник должен запускаться ровно одним шагом').toBe(1);
      const launch = all[runAts[0]];
      expect(runAts[0]).toBeGreaterThan(checkoutAt);
      expect(launch.run ?? '').toMatch(/^\s*nohup node \.xai-shim\/scripts\/xai-anthropic-shim\.mjs\b/m);
      // Запуск не из рабочей копии (и не из пути без точки): `node scripts/…`, `./scripts/…`.
      expect(launch.run ?? '').not.toMatch(/node\s+(\.\/)?scripts\/xai-anthropic-shim/);
      expect(launch.if ?? '').toMatch(/(^|&& )vars\.AGENTS_PROVIDER == 'xai'$/);
      // Оба шага — до руки: иначе рука шла бы на 127.0.0.1:8787 без переходника.
      const handAt = all.findIndex((st) => (st.uses ?? '').startsWith('anthropics/claude-code-action'));
      expect(runAts[0]).toBeLessThan(handAt);
      // Пустой XAI_API_KEY останавливает прогон до руки, а не молча уходит на другой ключ.
      expect(launch.run ?? '').toMatch(/\[ -z "\$XAI_KEY_SET" \][^\n]*exit 1/);
    });

    it(`${wf} — при xai пустой XAI_API_KEY не подменяется ключом Anthropic`, () => {
      // Ключ Anthropic на api.x.ai — утечка чужого секрета (ревью безопасности #4289).
      const m = src.match(/anthropic_api_key: \$\{\{ (.+) \}\}/);
      expect(m, 'нет anthropic_api_key').not.toBeNull();
      const expr = (m as RegExpMatchArray)[1];
      const xaiBranch = expr.match(/vars\.AGENTS_PROVIDER == 'xai' && \((secrets\.XAI_API_KEY \|\| '[^']+')\)/);
      expect(xaiBranch, 'ветка xai не защищена скобкой с запасным значением').not.toBeNull();
      // Запасное значение — не секрет Anthropic/OpenRouter.
      expect((xaiBranch as RegExpMatchArray)[1]).not.toMatch(/ANTHROPIC|OPENROUTER/);
    });


    it(`${wf} — токен подписки только при AGENTS_PROVIDER=subscription, и тогда без ключа`, () => {
      // 02.01: токен подписки задан, но лишь в ветке subscription; при любом
      // другом провайдере он пуст, а при subscription пуст ключ API — ключ
      // старше токена, и рядом они снова сделали бы отказ нечитаемым.
      const lines = src.match(/^\s*claude_code_oauth_token:.*$/gm) ?? [];
      expect(lines).toEqual(["          claude_code_oauth_token: ${{ vars.AGENTS_PROVIDER == 'subscription' && secrets.CLAUDE_CODE_OAUTH_TOKEN || '' }}"]);
      // Вычисляем сами выражения: в GitHub Actions пустая строка ложна, и
      // `условие && '' || другое` отдаёт «другое».
      type H = { id?: string; env?: Record<string, unknown>; with?: Record<string, unknown> };
      const jobs = (load(src) as { jobs: Record<string, { steps: H[] }> }).jobs;
      const hand = Object.values(jobs).flatMap((j) => j.steps ?? []).find((st) => st.id === 'hand')!;
      const secrets = { ANTHROPIC_API_KEY: 'k-anthropic', OPENROUTER_API_KEY: 'k-openrouter', XAI_API_KEY: 'k-xai', CLAUDE_CODE_OAUTH_TOKEN: 't-subscription' };
      const evaluate = (v: unknown, provider: string): string => {
        const m = String(v ?? '').match(/^\$\{\{\s*(.*)\s*\}\}$/);
        if (!m) return String(v ?? '');
        const out = new Function('vars', 'secrets', 'return (' + m[1].replace(/([!=])==/g, '$1==') + ');')({ AGENTS_PROVIDER: provider }, secrets);
        return out === false || out == null ? '' : String(out);
      };
      expect(evaluate(hand.with?.anthropic_api_key, 'subscription')).toBe('');
      expect(evaluate(hand.env?.ANTHROPIC_BASE_URL, 'subscription')).toBe('');
      expect(evaluate(hand.with?.claude_code_oauth_token, 'subscription')).toBe('t-subscription');
      for (const [provider, key, url] of [
        ['', 'k-anthropic', 'https://api.anthropic.com'],
        ['anthropic', 'k-anthropic', 'https://api.anthropic.com'],
        ['openrouter', 'k-openrouter', 'https://openrouter.ai/api'],
        ['xai', 'k-xai', 'http://127.0.0.1:8787'],
      ]) {
        expect(evaluate(hand.with?.anthropic_api_key, provider), provider).toBe(key);
        expect(evaluate(hand.env?.ANTHROPIC_BASE_URL, provider), provider).toBe(url);
        expect(evaluate(hand.with?.claude_code_oauth_token, provider), provider).toBe('');
      }
    });

    it(`${wf} — при подписке роли моделей Claude закреплены явно`, () => {
      for (const [v, role] of [['ANTHROPIC_DEFAULT_HAIKU_MODEL', 'haiku'], ['ANTHROPIC_DEFAULT_SONNET_MODEL', 'sonnet'], ['ANTHROPIC_DEFAULT_OPUS_MODEL', 'opus']] as const) {
        expect(src).toContain(`${v}: \${{ vars.AGENTS_PROVIDER == 'subscription' && '${SUB_ROLES[role]}' ||`);
      }
      const sub = wf === '.github/workflows/issue-triage.yml' ? SUB_ROLES.haiku : SUB_ROLES.sonnet;
      expect(src).toContain(`CLAUDE_CODE_SUBAGENT_MODEL: \${{ vars.AGENTS_PROVIDER == 'subscription' && '${sub}' ||`);
    });

    it(`${wf} — лимит подписки один раз повторяет шаг на xAI, запасной шаг без токена подписки`, () => {
      type St = { name?: string; uses?: string; if?: string; id?: string; env?: Record<string, unknown>; with?: Record<string, unknown>; 'continue-on-error'?: boolean };
      const jobs = (load(src) as { jobs: Record<string, { steps: St[] }> }).jobs;
      const all = (Object.values(jobs).find((j) => j.steps.some((st) => st.id === 'hand')) ?? { steps: [] as St[] }).steps;
      const handAt = all.findIndex((st) => st.id === 'hand');
      const limitAt = all.findIndex((st) => st.id === 'sub_limit');
      const fbAt = all.findIndex((st) => st.id === 'hand_fb');
      expect(limitAt).toBeGreaterThan(handAt);
      expect(fbAt).toBeGreaterThan(limitAt);
      expect(all[limitAt].if ?? '').toContain("vars.AGENTS_PROVIDER == 'subscription' && steps.hand.outcome == 'failure'");
      expect(all[fbAt].if ?? '').toContain("steps.sub_limit.outputs.retry == 'true'");
      expect(all[fbAt].uses).toBe(all[handAt].uses);
      expect(all[fbAt].with?.claude_code_oauth_token).toBeUndefined();
      expect(String(all[fbAt].with?.anthropic_api_key)).toContain('secrets.XAI_API_KEY');
      expect(all[fbAt].env?.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:8787');
      // Тот же промпт и те же инструменты, что у основного шага.
      const extra = String(all[handAt].with?.prompt ?? '').split(String.fromCharCode(10)).filter((l) => l.startsWith("$" + "{{ vars.AGENTS_PROVIDER == 'subscription' && '") && l.endsWith("' || '' }}"));
      expect(extra.length).toBeLessThanOrEqual(1);
      let primaryPrompt = String(all[handAt].with?.prompt ?? '');
      for (const l of extra) primaryPrompt = primaryPrompt.replace(l + String.fromCharCode(10), '');
      expect(all[fbAt].with?.prompt).toBe(primaryPrompt);
      // Запасной переходник — из main, между проверкой лимита и запасным шагом.
      const shimAt = all.findIndex((st) => st.with?.path === '.xai-shim-fb');
      expect(shimAt).toBeGreaterThan(limitAt);
      expect(shimAt).toBeLessThan(fbAt);
      expect(all[shimAt].with).toMatchObject({ ref: 'main', 'persist-credentials': false });
    });

    it(`${wf} — модель одна на весь файл, второй головы нет`, () => {
      // Комментарии не в счёт: у свипера «--model» стоит и в пояснении,
      // почему модель прибита. Судится код, а не слово.
      const code = src.replace(/^[ \t]*#.*$/gm, '');
      // Второй `--model` — только у запасного шага xAI (02.01).
      expect(code.match(/(?<![\w-])--model /g) ?? []).toHaveLength(2);
      // Запасная модель внутри подписки при перегрузке основной — не больше одной строки.
      // Ещё две строки у claude.yml и weekly-chronicle.yml: grok-4.7 после grok-5-beta
      // в режиме AGENTS_PROVIDER=xai и в запасном шаге xAI.
      const mainIsXai5 = wf === '.github/workflows/claude.yml' || wf === '.github/workflows/weekly-chronicle.yml';
      expect((code.match(/--fallback-model /g) ?? []).length).toBe(mainIsXai5 ? 3 : 1);
      if (mainIsXai5) {
        expect(code).toContain("vars.AGENTS_PROVIDER == 'xai' && '--fallback-model grok-4.7' || ''");
        expect(code).toMatch(/id: hand_fb[\s\S]*--model grok-5-beta\n\s+--fallback-model grok-4\.7\n/);
      } else {
        expect(code).not.toContain('--fallback-model grok-4.7');
        expect(code).toMatch(/id: hand_fb[\s\S]*--model grok-4\.3\n/);
      }
    });
  }
});

/**
 * Версию Claude Code руке ставит сам экшен — свою для каждого пина
 * (`src/entrypoints/run.ts`): пин от 02.10 ставил 2.1.288, от 06.11 — 2.1.319.
 * Рука, отставшая пином, тихо работала бы на старом клиенте: без новых правок
 * расхода, а модель новее клиента отвечает 400 «Claude Code … does not
 * support this model» (так у ревьюера на 2.1.197, PR #3083).
 */
describe('экшен рук — один пин на всех', () => {
  it('все руки на одном sha claude-code-action, закреплённом полностью', () => {
    const pins = HANDS.map((wf) => {
      const src = readFileSync(join(process.cwd(), wf), 'utf-8');
      return [...src.matchAll(/uses: anthropics\/claude-code-action@([0-9a-f]{40})\b/g)].map((m) => m[1]);
    });
    // Два шага экшена на руку: основной и запасной xAI после лимита подписки (02.01).
    for (const p of pins) expect(p).toHaveLength(2);
    expect(new Set(pins.flat()).size).toBe(1);
  });
});

/**
 * Замер 06.09: прогон 59 issue-triage умер за две секунды с
 * «Action failed with error: Unsupported event type: push». Так же молча
 * умирал бы всякий запуск маркером — и у летописца тоже. Маркер обязан
 * переводиться в workflow_dispatch, а шаг руки — не запускаться на push.
 */
describe('маркер не доезжает до руки напрямую', () => {
  for (const wf of HANDS) {
    const src = readFileSync(join(process.cwd(), wf), 'utf-8');
    if (!/^\s{2}push:/m.test(src)) continue;

    it(`${wf} — у push своя работа-переводчик в workflow_dispatch`, () => {
      expect(src).toMatch(/if: github\.event_name == 'push'/);
      expect(src).toMatch(/gh workflow run [\w.-]+\.yml/);
    });

    it(`${wf} — работа с рукой на push не запускается`, () => {
      expect(src).toMatch(/if: github\.event_name != 'push'/);
    });

    // Прогон 61: переводчик сработал, а рука отказала — «Workflow initiated
    // by non-human actor: github-actions (type: Bot)». Переводчик без этого
    // разрешения бесполезен: он рождает прогон, который отвергают.
    it(`${wf} — инициатор-бот переводчика разрешён поимённо, не звёздочкой`, () => {
      expect(src).toMatch(/allowed_bots: github-actions\s*$/m);
      expect(src).not.toMatch(/allowed_bots:\s*['"]?\*/);
    });
  }

  it('список поддерживаемых событий не содержит push — иначе перевод не нужен', () => {
    expect(SUPPORTED_EVENTS).not.toContain('push' as never);
  });
});

describe('issues владельца берутся в работу без маркеров', () => {
  const src = readFileSync(join(process.cwd(), '.github/workflows/claude.yml'), 'utf-8');

  it('автор OWNER/MEMBER/COLLABORATOR запускает конвейер сам по себе', () => {
    expect(src).toMatch(/author_association/);
    expect(src).toMatch(/"OWNER", "MEMBER", "COLLABORATOR"/);
  });

  it('лейбл ночного триажа по-прежнему второй вход', () => {
    expect(src).toMatch(/github\.event\.label\.name == 'agent-proposal'/);
  });
});

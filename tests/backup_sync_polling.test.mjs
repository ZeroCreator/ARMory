import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const appJsPath = new URL('../app/static/js/app.js', import.meta.url);
const appJs = readFileSync(appJsPath, 'utf8');

function getSource(startMarker, endMarker) {
    const start = appJs.indexOf(startMarker);
    const end = appJs.indexOf(endMarker, start);
    assert.notEqual(start, -1, `Не найден участок ${startMarker}`);
    assert.notEqual(end, -1, `Не найден конец участка ${endMarker}`);
    return appJs.slice(start, end);
}

const apiSource = getSource('class ApiNetworkError', '\nfunction formatDate(');
const pollSource = getSource('function pollBackupJobStatus(jobId, kind)', '\nasync function syncExport()');
const alexandritePollSource = getSource(
    'function pollAlexandriteExportStatus(jobId)',
    '\nasync function syncAlexandriteExport()',
);

function createHarness(fetch) {
    const timers = [];
    const statuses = [];
    const buttons = new Map([
        ['sync-export-btn', { disabled: true }],
        ['backup-create-btn', { disabled: true }],
        ['alexandrite-sync-export-btn', { disabled: true }],
    ]);
    const sandbox = {
        API_BASE: '/api',
        fetch,
        setTimeout: (callback, delay) => timers.push({ callback, delay }),
        document: { getElementById: (id) => buttons.get(id) },
        setBackupArchiveProgress: () => {},
        setBackupProgress: () => {},
        setAlexandriteBackupProgress: () => {},
        setBackupStatus: (message, isError) => statuses.push({ message, isError }),
        computeBackupPercent: () => 100,
        formatBackupProgressText: () => '',
        setBackupSyncDate: () => {},
        loadBackupArchives: () => {},
        loadAlexandriteBackupStats: () => {},
    };

    vm.runInNewContext(`${apiSource}\n${pollSource}\n${alexandritePollSource}`, sandbox);
    return { sandbox, timers, statuses, buttons };
}

function jsonResponse(data, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => data,
    };
}

test('после сетевого сбоя опрос продолжает синхронизацию до завершения задачи', async () => {
    const responses = [
        new TypeError('Failed to fetch'),
        { status: 'completed', stats: { db_uploaded: true, files_uploaded: 1, files_skipped: 0 } },
    ];
    const requestedUrls = [];
    const harness = createHarness(async (url) => {
        requestedUrls.push(url);
        const response = responses.shift();
        if (response instanceof Error) throw response;
        return jsonResponse(response);
    });

    vm.runInContext("pollBackupJobStatus('sync-job', 'export')", harness.sandbox);
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(requestedUrls, ['/api/backup/job/sync-job']);
    assert.equal(harness.timers.length, 1);
    assert.equal(harness.timers[0].delay, 1000);
    assert.equal(harness.buttons.get('sync-export-btn').disabled, true);
    assert.equal(harness.statuses.length, 0);

    const retry = harness.timers.shift();
    await retry.callback();

    assert.deepEqual(requestedUrls, [
        '/api/backup/job/sync-job',
        '/api/backup/job/sync-job',
    ]);
    assert.equal(harness.timers.length, 0);
    assert.equal(harness.buttons.get('sync-export-btn').disabled, false);
    assert.equal(harness.buttons.get('backup-create-btn').disabled, false);
    assert.deepEqual(harness.statuses.at(-1), {
        message: 'Сохранено на Яндекс.Диск. БД: да, файлов загружено: 1, пропущено: 0.',
        isError: false,
    });
});

test('ошибка API с HTTP-ответом не повторяется как сетевой сбой', async () => {
    const harness = createHarness(async () => jsonResponse({ detail: 'Сервис недоступен' }, 503));

    vm.runInContext("pollBackupJobStatus('sync-job', 'export')", harness.sandbox);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(harness.timers.length, 0);
    assert.equal(harness.buttons.get('sync-export-btn').disabled, false);
    assert.deepEqual(harness.statuses.at(-1), {
        message: 'Ошибка синхронизация: Сервис недоступен',
        isError: true,
    });
});

test('опрос синхронизации Alexandrite также восстанавливается после сетевого сбоя', async () => {
    const responses = [
        new TypeError('Failed to fetch'),
        { status: 'completed', uploaded: 2, last_sync: '10.12.2026 13:00' },
    ];
    const harness = createHarness(async () => {
        const response = responses.shift();
        if (response instanceof Error) throw response;
        return jsonResponse(response);
    });

    vm.runInContext("pollAlexandriteExportStatus('alexandrite-job')", harness.sandbox);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(harness.timers.length, 1);
    assert.equal(harness.timers[0].delay, 1000);
    assert.equal(harness.buttons.get('alexandrite-sync-export-btn').disabled, true);

    const retry = harness.timers.shift();
    await retry.callback();

    assert.equal(harness.timers.length, 0);
    assert.equal(harness.buttons.get('alexandrite-sync-export-btn').disabled, false);
    assert.deepEqual(harness.statuses.at(-1), {
        message: 'Готово. Загружено: 2.',
        isError: false,
    });
});

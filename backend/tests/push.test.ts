import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory stand-ins for the models the push service uses.
const state = vi.hoisted(() => ({ announcements: [] as any[], employees: [] as any[], devices: [] as any[], webSent: [] as any[], deleted: [] as string[], audit: [] as any[] }));

vi.mock('../src/config/env.js', () => ({ env: { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:test@example.com', WEB_ORIGIN: 'https://app.example.com' } }));
vi.mock('web-push', () => ({ default: {
  setVapidDetails: vi.fn(),
  sendNotification: vi.fn(async (subscription: any, payload: string) => {
    if (subscription.endpoint.includes('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    state.webSent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
  })
} }));
const lean = (value: any) => ({ lean: async () => value, select: () => ({ lean: async () => value }) });
vi.mock('../src/models.js', () => ({
  Announcement: {
    find: () => lean(state.announcements.filter(item => item.status === 'PUBLISHED' && !item.pushSentAt && (!item.publishAt || item.publishAt <= new Date()))),
    findOneAndUpdate: (filter: any, update: any) => {
      const item = state.announcements.find(entry => entry._id === filter._id && !entry.pushSentAt);
      if (item) item.pushSentAt = update.$set.pushSentAt;
      return lean(item ?? null);
    },
    updateOne: async (filter: any, update: any) => {
      const item = state.announcements.find(entry => entry._id === filter._id);
      if (item && update.$set) Object.assign(item, update.$set);
      if (item && update.$unset) for (const key of Object.keys(update.$unset)) delete item[key];
    }
  },
  AuditLog: { create: async (entry: any) => { state.audit.push(entry); } },
  Employee: { find: (filter: any) => lean(state.employees.filter(employee => employee.status === 'ACTIVE' && (!filter.department || filter.department.$in.includes(employee.department)))) },
  PushDevice: {
    find: (filter: any) => lean(state.devices.filter(device => filter.employeeId.$in.includes(device.employeeId))),
    deleteOne: async (filter: any) => { state.deleted.push(String(filter._id)); }
  }
}));

const fetchMock = vi.fn(async (_url: string, init: any) => ({ ok: true, json: async () => ({ data: JSON.parse(init.body).map((message: any) => message.to.includes('old') ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' }) }) }));
vi.stubGlobal('fetch', fetchMock);

const { notifySalarySlipPublished, sendDueAnnouncementPushes } = await import('../src/services/push.js');

describe('announcement phone notifications', () => {
  beforeEach(() => {
    state.webSent = []; state.deleted = []; state.audit = []; fetchMock.mockClear();
    state.employees = [{ employeeId: 'AE1', status: 'ACTIVE', department: 'IT' }, { employeeId: 'AE2', status: 'ACTIVE', department: 'HR' }];
    state.devices = [
      { _id: 'd1', employeeId: 'AE1', kind: 'web', key: 'https://push.example/one', subscription: { endpoint: 'https://push.example/one', keys: {} } },
      { _id: 'd2', employeeId: 'AE1', kind: 'expo', key: 'ExponentPushToken[abc]' },
      { _id: 'd3', employeeId: 'AE2', kind: 'web', key: 'https://push.example/gone', subscription: { endpoint: 'https://push.example/gone', keys: {} } },
      { _id: 'd4', employeeId: 'AE2', kind: 'expo', key: 'ExponentPushToken[old]' }
    ];
  });

  it('sends a live announcement once to every targeted device and drops dead devices', async () => {
    state.announcements = [{ _id: 'a1', status: 'PUBLISHED', title: 'Office closed', body: 'Closed on   25 December.', targetRoles: ['EMPLOYEE'], officeIds: [], departments: [], updatedAt: new Date() }];
    await sendDueAnnouncementPushes();
    expect(state.webSent).toEqual([{ endpoint: 'https://push.example/one', payload: { title: 'Office closed', body: 'Closed on 25 December.', url: '/?announcement=a1#employee-announcements', tag: 'announcement-a1' } }]);
    const expoMessages = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(expoMessages.map((message: any) => message.to)).toEqual(['ExponentPushToken[abc]', 'ExponentPushToken[old]']);
    expect(expoMessages[0]).toMatchObject({ title: 'Office closed', data: { url: '/?announcement=a1#employee-announcements' }, channelId: 'announcements' });
    expect(state.deleted.sort()).toEqual(['d3', 'd4']);
    // What it reached is kept on the announcement and in the audit log.
    expect(state.announcements[0].pushStats).toEqual({ employees: 2, devices: 4, delivered: 2, failed: 0, removed: 2 });
    expect(state.audit).toEqual([{ actor: 'system', actorRole: 'SYSTEM', action: 'ANNOUNCEMENT_PUSHED', target: 'a1', metadata: { employees: 2, devices: 4, delivered: 2, failed: 0, removed: 2 } }]);

    // Already sent: nothing goes out again.
    state.webSent = []; fetchMock.mockClear();
    await sendDueAnnouncementPushes();
    expect(state.webSent).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('only notifies the departments an announcement targets', async () => {
    state.announcements = [{ _id: 'a2', status: 'PUBLISHED', title: 'HR only', body: 'x', targetRoles: ['EMPLOYEE'], officeIds: [], departments: ['IT'], updatedAt: new Date() }];
    await sendDueAnnouncementPushes();
    expect(state.webSent.map(item => item.endpoint)).toEqual(['https://push.example/one']);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).map((message: any) => message.to)).toEqual(['ExponentPushToken[abc]']);
  });

  it('waits for a scheduled announcement, and does not push old ones when switched on', async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000);
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    state.announcements = [
      { _id: 'a3', status: 'PUBLISHED', title: 'Later', body: 'x', publishAt: future, targetRoles: [], officeIds: [], departments: [] },
      { _id: 'a4', status: 'PUBLISHED', title: 'Old', body: 'x', publishAt: old, targetRoles: [], officeIds: [], departments: [] }
    ];
    await sendDueAnnouncementPushes();
    expect(state.webSent).toEqual([]);
    expect(state.announcements[0].pushSentAt).toBeUndefined();
    expect(state.announcements[1].pushSentAt).toBeInstanceOf(Date);
    expect(state.announcements[1].pushStats).toMatchObject({ skipped: 'TOO_OLD' });
  });

  it('counts devices the push service could not reach as failed', async () => {
    state.announcements = [{ _id: 'a5', status: 'PUBLISHED', title: 'Retry', body: 'x', targetRoles: [], officeIds: [], departments: [], updatedAt: new Date() }];
    fetchMock.mockImplementationOnce(async () => { throw new Error('network down'); });
    await sendDueAnnouncementPushes();
    expect(state.announcements[0].pushStats).toMatchObject({ devices: 4, delivered: 1, failed: 2, removed: 1 });
  });
});

describe('salary slip notifications', () => {
  beforeEach(() => {
    state.webSent = []; state.deleted = []; state.audit = []; fetchMock.mockClear();
    state.devices = [
      { _id: 'd1', employeeId: 'AE1', kind: 'web', key: 'https://push.example/one', subscription: { endpoint: 'https://push.example/one', keys: {} } },
      { _id: 'd2', employeeId: 'AE2', kind: 'web', key: 'https://push.example/two', subscription: { endpoint: 'https://push.example/two', keys: {} } }
    ];
  });

  it('tells only that employee their slip is ready, without showing any amount', async () => {
    await notifySalarySlipPublished({ _id: 'p1', employeeId: 'AE1', period: '2026-11' }, false);
    expect(state.webSent).toEqual([{ endpoint: 'https://push.example/one', payload: { title: 'Salary slip ready', body: 'Your salary slip for November 2026 is ready. Tap to view or download it.', url: '/#salary-slips', tag: 'payslip-p1' } }]);
    expect(state.audit[0]).toMatchObject({ action: 'SALARY_SLIP_PUSHED', target: 'AE1', metadata: { payrollId: 'p1', period: '2026-11', updated: false, delivered: 1 } });
  });

  it('says the slip was corrected when it is published again', async () => {
    await notifySalarySlipPublished({ _id: 'p1', employeeId: 'AE1', period: '2026-11' }, true);
    expect(state.webSent[0].payload.title).toBe('Salary slip updated');
  });

  it('never throws, so a push problem cannot undo a publish', async () => {
    state.devices = [{ _id: 'd9', employeeId: 'AE1', kind: 'web', key: 'x', subscription: null }];
    await expect(notifySalarySlipPublished({ _id: 'p2', employeeId: 'AE1', period: '2026-11' }, false)).resolves.not.toThrow();
  });
});

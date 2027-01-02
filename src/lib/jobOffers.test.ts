import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  tables: {} as Record<string, unknown>,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: mocks.rpc,
    functions: { invoke: mocks.invoke },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: mocks.tables[table] ?? null,
            error: null,
          }),
        }),
      }),
    }),
  },
}));

import {
  JOB_OFFER_STATUSES,
  OFFER_TTL_HOURS,
  isJobOfferStatus,
  isOpenOffer,
  isOfferExpired,
  canBeOffered,
  declinedBy,
  isDispatchBlockerRefusal,
  buildOfferNotificationTargets,
  buildAcceptNotificationTargets,
  notifyOfferAssigned,
  offerJob,
  acceptJobOffer,
  type JobOffer,
} from './jobOffers';

const row = (
  landscaper_id: string,
  status: JobOffer['status'],
  responded_at: string | null = null,
): Pick<JobOffer, 'landscaper_id' | 'status' | 'responded_at'> => ({
  landscaper_id,
  status,
  responded_at,
});

describe('jobOffers', () => {
  it('status vocabulary matches the job_assignments CHECK after the offer migration', () => {
    expect(JOB_OFFER_STATUSES).toEqual([
      'offered',
      'assigned',
      'accepted',
      'declined',
      'completed',
      'expired',
    ]);
    expect(isJobOfferStatus('offered')).toBe(true);
    expect(isJobOfferStatus('declined')).toBe(true);
    expect(isJobOfferStatus('expired')).toBe(true);
    expect(isJobOfferStatus('pending')).toBe(false);
    expect(isJobOfferStatus(null)).toBe(false);
  });

  it('the TTL mirror matches the SQL config function value', () => {
    expect(OFFER_TTL_HOURS).toBe(24);
  });

  it('an expired row does not block a fresh offer, and expiry is judged by the deadline', () => {
    expect(canBeOffered([row('op-a', 'expired')], 'op-a')).toBe(true);
    expect(
      canBeOffered([row('op-a', 'expired'), row('op-a', 'declined')], 'op-a'),
    ).toBe(false);
    const now = new Date('2027-01-02T12:00:00Z');
    expect(
      isOfferExpired({ status: 'offered', expires_at: '2027-01-02T11:59:00Z' }, now),
    ).toBe(true);
    expect(
      isOfferExpired({ status: 'offered', expires_at: '2027-01-02T12:01:00Z' }, now),
    ).toBe(false);
    expect(isOfferExpired({ status: 'offered', expires_at: null }, now)).toBe(false);
    expect(isOfferExpired({ status: 'expired', expires_at: null }, now)).toBe(true);
    expect(
      isOfferExpired({ status: 'accepted', expires_at: '2027-01-02T11:59:00Z' }, now),
    ).toBe(false);
  });

  it('only an offered row is an open offer', () => {
    expect(isOpenOffer({ status: 'offered' })).toBe(true);
    expect(isOpenOffer({ status: 'accepted' })).toBe(false);
    expect(isOpenOffer({ status: 'declined' })).toBe(false);
  });

  it('an operator with no history can be offered the job', () => {
    expect(canBeOffered([], 'op-a')).toBe(true);
    expect(canBeOffered([row('op-b', 'declined')], 'op-a')).toBe(true);
  });

  it('an operator who declined can never be offered the same job again', () => {
    const history = [row('op-a', 'declined', '2027-01-01T10:00:00Z')];
    expect(canBeOffered(history, 'op-a')).toBe(false);
  });

  it('a live or settled row for the pair also blocks a fresh offer', () => {
    expect(canBeOffered([row('op-a', 'offered')], 'op-a')).toBe(false);
    expect(canBeOffered([row('op-a', 'accepted')], 'op-a')).toBe(false);
    expect(canBeOffered([row('op-a', 'completed')], 'op-a')).toBe(false);
  });

  it('declinedBy lists decliners in decline order and nobody else', () => {
    const history = [
      row('op-b', 'declined', '2027-01-01T12:00:00Z'),
      row('op-c', 'accepted', '2027-01-01T13:00:00Z'),
      row('op-a', 'declined', '2027-01-01T09:00:00Z'),
    ];
    expect(declinedBy(history)).toEqual(['op-a', 'op-b']);
    expect(declinedBy([])).toEqual([]);
  });

  it('offer targets name the job for the offered operator only', () => {
    expect(
      buildOfferNotificationTargets({
        jobId: 'job-1',
        landscaperId: 'op-a',
        landscaperUserId: 'user-a',
        serviceName: 'Lawn Care',
      }),
    ).toEqual([
      {
        user_id: 'user-a',
        role: 'landscaper',
        title: 'New Job Offer',
        message: 'You have been offered a job: Lawn Care',
        link: '/landscaper-dashboard/jobs',
        metadata: { job_id: 'job-1', landscaper_id: 'op-a' },
      },
    ]);
    expect(
      buildOfferNotificationTargets({
        jobId: 'job-1',
        landscaperId: 'op-a',
        landscaperUserId: null,
      }),
    ).toEqual([]);
  });

  it('accept targets mirror NewRequests: client only, SMS only with a usable phone', () => {
    const withPhone = buildAcceptNotificationTargets({
      jobId: 'job-1',
      landscaperId: 'op-a',
      clientUserId: 'client-1',
      serviceName: 'Lawn Care',
      customerPhone: '7045551234',
    });
    expect(withPhone).toHaveLength(1);
    expect(withPhone[0].role).toBe('client');
    expect(withPhone[0].title).toBe('Landscaper Assigned');
    expect(withPhone[0].link).toBe('/client-dashboard/jobs');
    expect(withPhone[0].sms_message).toContain('Lawn Care');
    const noPhone = buildAcceptNotificationTargets({
      jobId: 'job-1',
      landscaperId: 'op-a',
      clientUserId: 'client-1',
      customerPhone: '123',
    });
    expect(noPhone[0].phone).toBeUndefined();
    expect(
      buildAcceptNotificationTargets({
        jobId: 'job-1',
        landscaperId: 'op-a',
        clientUserId: null,
      }),
    ).toEqual([]);
  });

  it('gate refusals are recognised by the guard wording', () => {
    expect(
      isDispatchBlockerRefusal(
        'Operator not dispatch-ready: Stripe payouts not ready',
      ),
    ).toBe(true);
    expect(isDispatchBlockerRefusal('operator already declined this job')).toBe(
      false,
    );
  });
});

describe('jobOffers notification wrapper', () => {
  const offerRow = {
    id: 'assign-1',
    job_id: 'job-1',
    landscaper_id: 'op-a',
    status: 'offered',
    assigned_at: null,
    offered_at: null,
    responded_at: null,
    decline_reason: null,
    notes: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tables = {
      landscapers: { user_id: 'user-a' },
      jobs: { service_name: 'Lawn Care', service_type: 'mowing' },
    };
    mocks.invoke.mockResolvedValue({ data: {}, error: null });
  });

  it('a successful offer fires notify-job-event with a landscaper target', async () => {
    mocks.rpc.mockResolvedValue({ data: offerRow, error: null });
    const result = await offerJob('job-1', 'op-a');
    expect(result).toEqual(offerRow);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    const [fnName, args] = mocks.invoke.mock.calls[0];
    expect(fnName).toBe('notify-job-event');
    expect(args.body.event).toBe('job_assigned');
    expect(args.body.job_id).toBe('job-1');
    expect(args.body.metadata.targets).toEqual([
      expect.objectContaining({
        user_id: 'user-a',
        role: 'landscaper',
        title: 'New Job Offer',
        link: '/landscaper-dashboard/jobs',
      }),
    ]);
    expect(args.body.metadata.targets[0].message).toContain('Lawn Care');
  });

  it('the offer still succeeds when the notification invoke fails', async () => {
    mocks.rpc.mockResolvedValue({ data: offerRow, error: null });
    mocks.invoke.mockResolvedValue({ data: null, error: { message: 'down' } });
    await expect(offerJob('job-1', 'op-a')).resolves.toEqual(offerRow);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it('the offer still succeeds when the notification invoke throws', async () => {
    mocks.rpc.mockResolvedValue({ data: offerRow, error: null });
    mocks.invoke.mockRejectedValue(new Error('network gone'));
    await expect(offerJob('job-1', 'op-a')).resolves.toEqual(offerRow);
  });

  it('no notification fires when the offer RPC itself fails', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'blocked' } });
    await expect(offerJob('job-1', 'op-a')).rejects.toThrow('blocked');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('notifyOfferAssigned returns false instead of throwing when its invoke throws', async () => {
    const throwingInvoke = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(
      notifyOfferAssigned('job-1', 'op-a', throwingInvoke),
    ).resolves.toBe(false);
    expect(throwingInvoke).toHaveBeenCalledTimes(1);
  });

  it('a successful RPC accept notifies the client', async () => {
    mocks.tables = {
      jobs: {
        client_id: 'client-1',
        customer_phone: '7045551234',
        service_name: 'Lawn Care',
      },
    };
    mocks.rpc.mockResolvedValue({
      data: { ...offerRow, status: 'accepted' },
      error: null,
    });
    const result = await acceptJobOffer('job-1', 'op-a');
    expect(result.status).toBe('accepted');
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    const [, args] = mocks.invoke.mock.calls[0];
    expect(args.body.event).toBe('job_assigned');
    expect(args.body.metadata.targets).toEqual([
      expect.objectContaining({
        user_id: 'client-1',
        role: 'client',
        title: 'Landscaper Assigned',
        link: '/client-dashboard/jobs',
      }),
    ]);
  });

  it('the accept still succeeds when its client notification fails', async () => {
    mocks.tables = { jobs: { client_id: 'client-1' } };
    mocks.rpc.mockResolvedValue({
      data: { ...offerRow, status: 'accepted' },
      error: null,
    });
    mocks.invoke.mockRejectedValue(new Error('down'));
    await expect(acceptJobOffer('job-1', 'op-a')).resolves.toMatchObject({
      status: 'accepted',
    });
  });
});

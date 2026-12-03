export type ReqStatus = 'pending' | 'paid' | 'expired' | 'review' | 'rejected';

export interface Photographer {
  id: string;
  email: string;
  name: string;
  studioName: string;
  upiId: string;
  bankName: string;
  bankSenders: string[];
  inboundAlias: string;
}

export interface EventSummary {
  id: string;
  photographerId: string;
  photographerName: string;
  photographerUpi: string;
  title: string;
  slug: string;
  date: string;
  location: string;
  description: string;
  defaultPricePaise: number;
  photoCount?: number;
  coverPreviewUrl?: string | null;
}

export interface PhotoItem {
  id: string;
  eventId: string;
  photographerId: string;
  title: string;
  filename: string;
  pricePaise: number;
  width: number;
  height: number;
  previewUrl: string;
}

export interface PayRequestInfo {
  id: string;
  photographerId: string;
  photographerName?: string;
  upiId?: string;
  inboundAlias?: string;
  eventId: string;
  photoIds: string[];
  basePaise: number;
  amountPaise: number;
  createdAt: number;
  expiresAt: number;
  status: ReqStatus;
  upi: string;
  qrDataUrl: string;
  utr?: string;
  reviewReason?: string;
  unlocked?: string[];
}

export interface AdminOverview {
  photographers: Photographer[];
  requests: Array<{
    id: string;
    photographerId: string;
    photographerName: string;
    upiId: string;
    eventId: string;
    eventTitle: string;
    guestId: string;
    photoIds: string[];
    basePaise: number;
    amountPaise: number;
    status: ReqStatus;
    utr?: string;
    reviewReason?: string;
    reviewedBy?: string;
    reviewNote?: string;
    createdAt: number;
    expiresAt: number;
  }>;
  reviewRequests: AdminOverview['requests'];
  transactions: Array<{
    _id: string;
    utr: string;
    photographerId?: string;
    amountPaise?: number;
    vpa?: string;
    paidAt?: number;
    receivedAt: number;
    outcome: string;
    reason?: string;
    requestId?: string;
    bankFormat?: string;
    simulated: boolean;
  }>;
  inboundLogs: Array<{
    _id: string;
    from: string;
    to?: string;
    subject?: string;
    authResults: string;
    bodySnippet: string;
    parsedBank?: string;
    parsedUtr?: string;
    parsedAmountPaise?: number;
    parsedVpa?: string;
    outcome: string;
    reason?: string;
    photographerId?: string;
    requestId?: string;
    simulated: boolean;
    receivedAt: number;
  }>;
  suspiciousLogs: AdminOverview['inboundLogs'];
  auditLogs: Array<{
    _id: string;
    actorType: string;
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    details?: Record<string, unknown>;
    createdAt: number;
  }>;
}


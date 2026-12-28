import type {
  ChatCitation,
  DocumentSourceType,
  DocumentStatus,
  DocumentVisibility,
  Role,
} from '@knowgate/shared';

/** Response shapes of the API endpoints the web app reads (dates arrive as ISO strings). */

export interface OrgSummary {
  id: string;
  name: string;
  role: Role;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  organizations: OrgSummary[];
}

export interface Organization {
  id: string;
  name: string;
  dailyTokenLimit: number;
  createdAt: string;
  role: Role;
}

export interface Member {
  userId: string;
  email: string;
  name: string;
  role: Role;
  joinedAt: string;
}

export interface Team {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
}

export interface TeamMember {
  userId: string;
  email: string;
  name: string;
}

export interface DocumentView {
  id: string;
  title: string;
  sourceType: DocumentSourceType;
  visibility: DocumentVisibility;
  status: DocumentStatus;
  createdById: string | null;
  createdAt: string;
  teamIds: string[];
  chunkCount: number;
}

export interface ChunkView {
  id: string;
  documentId: string;
  documentTitle: string;
  position: number;
  reference: string | null;
  content: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  citations: ChatCitation[] | null;
  createdAt: string;
}

export interface ConversationDetail {
  id: string;
  createdAt: string;
  messages: StoredMessage[];
}

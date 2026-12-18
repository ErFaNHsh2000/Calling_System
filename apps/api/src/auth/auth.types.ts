export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  roles: string[];
  servicePointIds: number[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthUser;
      authSessionId?: string;
    }
  }
}

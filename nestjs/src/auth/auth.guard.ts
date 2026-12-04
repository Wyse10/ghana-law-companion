import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Request } from "express";
import { AuthService, AuthUser } from "./auth.service";

export interface AuthenticatedRequest extends Request {
  user: AuthUser;
}

export function readCookie(request: Request, name: string): string | undefined {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return undefined;
  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return undefined;
  return cookie.slice(name.length + 1);
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.origin;
  if (!origin) return;

  const forwardedProtocol = request.headers["x-forwarded-proto"];
  const protocol =
    (Array.isArray(forwardedProtocol) ? forwardedProtocol[0] : forwardedProtocol)
      ?.split(",")[0]
      ?.trim() || request.protocol;
  const requestOrigin = `${protocol}://${request.headers.host}`;
  const configuredOrigin = process.env.APP_ORIGIN?.replace(/\/$/, "");
  if (origin !== requestOrigin && origin !== configuredOrigin) {
    throw new ForbiddenException("Cross-origin request rejected.");
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    assertSameOrigin(request);
    request.user = await this.authService.authenticate(
      readCookie(request, "ghana_law_session"),
    );
    return true;
  }
}

import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import { IsEmail, IsString, MaxLength, MinLength } from "class-validator";
import type { Request, Response } from "express";

class CredentialsDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  password!: string;
}

@Controller("auth")
export class AuthController {
  private get fastApiUrl(): string {
    return process.env.FASTAPI_URL || "http://127.0.0.1:8000";
  }

  private get apiKey(): string {
    return process.env.API_KEY || "";
  }

  @Post("register")
  register(
    @Body() body: CredentialsDto,
    @Res() response: Response,
  ): Promise<void> {
    return this.proxy("/api/v1/auth/register", "POST", response, undefined, body);
  }

  @Post("login")
  login(
    @Body() body: CredentialsDto,
    @Res() response: Response,
  ): Promise<void> {
    return this.proxy("/api/v1/auth/login", "POST", response, undefined, body);
  }

  @Post("logout")
  logout(
    @Headers("cookie") cookie: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    return this.proxy("/api/v1/auth/logout", "POST", response, cookie);
  }

  @Get("me")
  currentAccount(
    @Headers("cookie") cookie: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    return this.proxy("/api/v1/auth/me", "GET", response, cookie);
  }

  @Get("google/login")
  googleLogin(@Res() response: Response): Promise<void> {
    return this.proxy(
      "/api/v1/auth/google/login",
      "GET",
      response,
      undefined,
      undefined,
      true,
    );
  }

  @Get("google/callback")
  googleCallback(
    @Headers("cookie") cookie: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const query = new URL(request.originalUrl, "http://localhost").search;
    return this.proxy(
      `/api/v1/auth/google/callback${query}`,
      "GET",
      response,
      cookie,
      undefined,
      true,
    );
  }

  private async proxy(
    path: string,
    method: "GET" | "POST",
    response: Response,
    cookie?: string,
    body?: CredentialsDto,
    preserveRedirect = false,
  ): Promise<void> {
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(`${this.fastApiUrl}${path}`, {
        method,
        headers: {
          "X-API-Key": this.apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new ServiceUnavailableException(
        "FastAPI is unavailable.",
        error instanceof Error ? error.message : undefined,
      );
    }

    const setCookies = upstream.headers.getSetCookie();
    if (setCookies.length > 0) {
      response.setHeader("Set-Cookie", setCookies);
    }
    if (preserveRedirect && upstream.headers.has("location")) {
      response
        .status(upstream.status)
        .setHeader("Location", upstream.headers.get("location") || "");
      response.end();
      return;
    }

    const responseBody = await upstream.text();
    response.status(upstream.status);
    response.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") || "application/json",
    );
    response.send(responseBody);
  }
}

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';

export function isValidApiKey(given: unknown, expected: string | undefined): boolean {
  if (!expected) return process.env.NODE_ENV !== 'production'; // unset key: open in dev, closed in prod
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest();
    if (isValidApiKey(req.headers['x-api-key'], this.config.get<string>('APP_API_KEY'))) return true;
    throw new UnauthorizedException('Invalid or missing API key');
  }
}

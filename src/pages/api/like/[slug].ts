import type { APIRoute } from "astro";
import { Redis } from "@upstash/redis/cloudflare";
import { env } from "cloudflare:workers";

export const prerender = false;

const MAX_LIKES = 1;

const JSON_HEADERS = {
  "content-type": "application/json",
  "Cache-Control": "no-store, max-age=0",
};

async function hashIp(ip: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${ip}:${salt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getRedis() {
  return new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
  });
}

export const POST: APIRoute = async ({ params, request }) => {
  const slug = params.slug;
  if (!slug) {
    return new Response(JSON.stringify({ error: "slug required" }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  const ip =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for") ??
    "127.0.0.1";

  const redis = getRedis();
  const userId = await hashIp(ip, env.LIKE_SALT);
  const userKey = `likes:${slug}:${userId}`;
  const totalKey = `likes:${slug}`;

  const userCount = Number(await redis.get(userKey)) || 0;

  if (userCount >= MAX_LIKES) {
    const total = Number(await redis.get(totalKey)) || 0;
    return new Response(
      JSON.stringify({ likes: total, userLikes: userCount, capped: true }),
      { headers: JSON_HEADERS }
    );
  }

  const [newUserCount, newTotal] = await redis
    .multi()
    .incr(userKey)
    .incr(totalKey)
    .exec();

  return new Response(
    JSON.stringify({ likes: newTotal, userLikes: newUserCount, capped: false }),
    { headers: JSON_HEADERS }
  );
};

export const GET: APIRoute = async ({ params, request }) => {
  const slug = params.slug;
  if (!slug) {
    return new Response(JSON.stringify({ error: "slug required" }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  const redis = getRedis();
  const total = Number(await redis.get(`likes:${slug}`)) || 0;

  let userLikes = 0;
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) {
    const userId = await hashIp(ip, env.LIKE_SALT);
    userLikes = Number(await redis.get(`likes:${slug}:${userId}`)) || 0;
  }

  return new Response(JSON.stringify({ likes: total, userLikes }), {
    headers: JSON_HEADERS,
  });
};
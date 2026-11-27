import mongoose from 'mongoose';
import { env } from './config/env.js';

// Retries the first connection so a database that is still starting (or a brief
// network blip during deploy) does not crash the API.
export async function connectDatabase(attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    try {
      await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000, socketTimeoutMS: 45_000, maxPoolSize: 20, retryWrites: true });
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`Database connection failed (attempt ${attempt}/${attempts}); retrying in ${attempt * 2}s.`);
      await new Promise(resolve => setTimeout(resolve, attempt * 2000));
    }
  }
}

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ timestamps: true, collection: 'idempotency_keys' })
export class Idempotency extends Document {
  @Prop({ required: true })
  key: string;

  @Prop({ default: 'public', index: true })
  tenantId: string;

  @Prop({ default: 'public', index: true })
  company: string;

  @Prop({ type: Object, required: true })
  response: any;

  @Prop({ required: true })
  method: string;

  @Prop({ required: true })
  path: string;

  @Prop({ required: true, type: Date })
  expiresAt: Date;
}

export const IdempotencySchema = SchemaFactory.createForClass(Idempotency);

// TTL Index: MongoDB automatically deletes documents when the current time is >= expiresAt
IdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// La llave es única por tenant/empresa; nunca global entre empresas.
IdempotencySchema.index(
  { tenantId: 1, company: 1, key: 1, method: 1, path: 1 },
  { unique: true },
);

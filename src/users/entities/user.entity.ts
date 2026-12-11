import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { tenantPlugin } from 'src/core/database/tenant.plugin';

export type UserLocalDocument = UserLocal & Document;

@Schema({ timestamps: true })
export class UserLocal {
  _id?: any;

  @Prop({
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    index: true,
  })
  email: string;

  @Prop({ required: true, select: false })
  password: string;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  lastName: string;

  @Prop()
  phone?: string;

  @Prop({
    type: [
      {
        name: String,
        codeRol: String,
        permissions: [
          {
            name: String,
            action: String,
            isActive: { type: Boolean, default: true },
          },
        ],
      },
    ],
    default: [],
  })
  roles: any[];

  @Prop({ type: Array, default: [] })
  permissions: any[];

  @Prop({ type: Array, default: [] })
  modules: any[];

  @Prop({ default: 'local' })
  authSource: string;

  @Prop()
  company?: string;

  @Prop({ required: true, index: true })
  tenantId: string;

  @Prop({ default: true })
  isActived: boolean;

  @Prop({ default: false })
  isAdmin: boolean;

  @Prop({ default: false })
  isSuperAdmin: boolean;

  @Prop({ default: true })
  isNewUser: boolean;

  @Prop({ default: true })
  mustChangePassword: boolean;

  @Prop({ default: false })
  isTrial: boolean;

  @Prop({ type: Date, default: null })
  trialStartedAt?: Date | null;

  @Prop({ type: Date, default: null })
  trialEndsAt?: Date | null;

  @Prop({ default: 0 })
  failedLoginAttempts: number;

  @Prop({ type: Date, default: null })
  lastFailedLoginAt?: Date | null;

  @Prop({ default: false })
  isBlocked: boolean;

  @Prop({ type: String, default: null })
  blockReason?: string | null;

  @Prop({ type: Date, default: null })
  blockedUntil?: Date | null;

  /** Identificadores de refresh tokens locales activos (sesiones). */
  @Prop({ type: [String], default: [] })
  refreshTokenIds: string[];
}

export const UserLocalSchema = SchemaFactory.createForClass(UserLocal);

UserLocalSchema.plugin(tenantPlugin);
UserLocalSchema.index({ tenantId: 1, company: 1 });
UserLocalSchema.index({ 'roles.codeRol': 1 });

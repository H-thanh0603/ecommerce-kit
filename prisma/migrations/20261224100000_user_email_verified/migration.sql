-- Email đã được chủ sở hữu xác minh (link mail / đặt lại mật khẩu / OAuth). NULL = chưa.
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

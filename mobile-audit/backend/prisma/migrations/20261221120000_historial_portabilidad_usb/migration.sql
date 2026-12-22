-- La portabilidad USB también se guarda en el historial: no tiene corrida de AWS.
ALTER TABLE "portability_runs" ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'aws';
ALTER TABLE "portability_runs" ALTER COLUMN "aws_run_arn" DROP NOT NULL;
ALTER TABLE "portability_runs" ALTER COLUMN "console_url" DROP NOT NULL;

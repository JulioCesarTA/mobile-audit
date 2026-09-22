-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "yaml_flows" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "app_package" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "yaml_flows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_runs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "yaml_flow_id" TEXT NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "summary" TEXT,
    "screenshot_url" TEXT,
    "startup_ms" INTEGER,
    "cpu_ms" INTEGER,
    "memory_peak_mb" DECIMAL(65,30),
    "memory_final_mb" DECIMAL(65,30),
    "battery_before" INTEGER,
    "battery_after" INTEGER,
    "jank_percent" DECIMAL(65,30),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portability_runs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "yaml_flow_id" TEXT NOT NULL,
    "aws_run_arn" TEXT NOT NULL,
    "console_url" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portability_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portability_devices" (
    "id" TEXT NOT NULL,
    "portability_run_id" TEXT NOT NULL,
    "device_name" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "os_version" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "device_minutes" DECIMAL(65,30),
    "screenshot_url" TEXT,

    CONSTRAINT "portability_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- AddForeignKey
ALTER TABLE "yaml_flows" ADD CONSTRAINT "yaml_flows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_yaml_flow_id_fkey" FOREIGN KEY ("yaml_flow_id") REFERENCES "yaml_flows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portability_runs" ADD CONSTRAINT "portability_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portability_runs" ADD CONSTRAINT "portability_runs_yaml_flow_id_fkey" FOREIGN KEY ("yaml_flow_id") REFERENCES "yaml_flows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portability_devices" ADD CONSTRAINT "portability_devices_portability_run_id_fkey" FOREIGN KEY ("portability_run_id") REFERENCES "portability_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

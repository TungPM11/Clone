CREATE TABLE "hpt_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hpt_chats" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "hpt_projects" ADD CONSTRAINT "hpt_projects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hpt_chats" ADD CONSTRAINT "hpt_chats_project_id_hpt_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."hpt_projects"("id") ON DELETE set null ON UPDATE no action;
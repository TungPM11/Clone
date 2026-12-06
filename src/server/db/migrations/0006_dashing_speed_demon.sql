CREATE TABLE "hpt_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" varchar(255),
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hpt_files" (
	"chat_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" text NOT NULL,
	"updated_at" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "hpt_files_chat_id_path_pk" PRIMARY KEY("chat_id","path")
);
--> statement-breakpoint
CREATE TABLE "hpt_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"role" varchar(16) NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'done' NOT NULL,
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hpt_chats" ADD CONSTRAINT "hpt_chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hpt_files" ADD CONSTRAINT "hpt_files_chat_id_hpt_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."hpt_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hpt_messages" ADD CONSTRAINT "hpt_messages_chat_id_hpt_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."hpt_chats"("id") ON DELETE cascade ON UPDATE no action;
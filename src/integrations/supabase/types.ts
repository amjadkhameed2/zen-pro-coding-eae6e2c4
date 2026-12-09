export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      api_keys: {
        Row: {
          api_key: string
          cooldown_until: string | null
          created_at: string
          created_by: string | null
          fail_count: number
          id: string
          is_active: boolean
          label: string
          last_error: string | null
          last_used_at: string | null
          priority: number
          provider: string
          updated_at: string
          usage_count: number
        }
        Insert: {
          api_key: string
          cooldown_until?: string | null
          created_at?: string
          created_by?: string | null
          fail_count?: number
          id?: string
          is_active?: boolean
          label: string
          last_error?: string | null
          last_used_at?: string | null
          priority?: number
          provider: string
          updated_at?: string
          usage_count?: number
        }
        Update: {
          api_key?: string
          cooldown_until?: string | null
          created_at?: string
          created_by?: string | null
          fail_count?: number
          id?: string
          is_active?: boolean
          label?: string
          last_error?: string | null
          last_used_at?: string | null
          priority?: number
          provider?: string
          updated_at?: string
          usage_count?: number
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          metadata: Json | null
          user_id: string
        }
        Insert: {
          action: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          user_id?: string
        }
        Relationships: []
      }
      case_documents: {
        Row: {
          case_id: string
          created_at: string
          doc_type: string | null
          filename: string
          filtered_text: string | null
          id: string
          mime_type: string
          ocr_error: string | null
          ocr_pages: number | null
          ocr_source: string | null
          ocr_status: string
          ocr_text: string | null
          page_count: number | null
          size_bytes: number | null
          storage_path: string
          updated_at: string
          user_id: string
        }
        Insert: {
          case_id: string
          created_at?: string
          doc_type?: string | null
          filename: string
          filtered_text?: string | null
          id?: string
          mime_type: string
          ocr_error?: string | null
          ocr_pages?: number | null
          ocr_source?: string | null
          ocr_status?: string
          ocr_text?: string | null
          page_count?: number | null
          size_bytes?: number | null
          storage_path: string
          updated_at?: string
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          doc_type?: string | null
          filename?: string
          filtered_text?: string | null
          id?: string
          mime_type?: string
          ocr_error?: string | null
          ocr_pages?: number | null
          ocr_source?: string | null
          ocr_status?: string
          ocr_text?: string | null
          page_count?: number | null
          size_bytes?: number | null
          storage_path?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "case_documents_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      cases: {
        Row: {
          created_at: string
          date_of_service: string | null
          document_number: string | null
          id: string
          notes: string | null
          patient_ref: string | null
          payer: string | null
          practice: string | null
          specialty: string | null
          status: Database["public"]["Enums"]["case_status"]
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          date_of_service?: string | null
          document_number?: string | null
          id?: string
          notes?: string | null
          patient_ref?: string | null
          payer?: string | null
          practice?: string | null
          specialty?: string | null
          status?: Database["public"]["Enums"]["case_status"]
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          date_of_service?: string | null
          document_number?: string | null
          id?: string
          notes?: string | null
          patient_ref?: string | null
          payer?: string | null
          practice?: string | null
          specialty?: string | null
          status?: Database["public"]["Enums"]["case_status"]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          case_id: string
          content: string
          created_at: string
          id: string
          metadata: Json | null
          role: Database["public"]["Enums"]["msg_role"]
          user_id: string
        }
        Insert: {
          case_id: string
          content: string
          created_at?: string
          id?: string
          metadata?: Json | null
          role: Database["public"]["Enums"]["msg_role"]
          user_id: string
        }
        Update: {
          case_id?: string
          content?: string
          created_at?: string
          id?: string
          metadata?: Json | null
          role?: Database["public"]["Enums"]["msg_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      coding_reports: {
        Row: {
          case_id: string
          created_at: string
          gaps: Json | null
          id: string
          model: string | null
          overall_confidence: string | null
          report: Json
          user_id: string
          validation: Json | null
          version: number
        }
        Insert: {
          case_id: string
          created_at?: string
          gaps?: Json | null
          id?: string
          model?: string | null
          overall_confidence?: string | null
          report: Json
          user_id: string
          validation?: Json | null
          version?: number
        }
        Update: {
          case_id?: string
          created_at?: string
          gaps?: Json | null
          id?: string
          model?: string | null
          overall_confidence?: string | null
          report?: Json
          user_id?: string
          validation?: Json | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "coding_reports_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_checks: {
        Row: {
          case_id: string
          created_at: string
          id: string
          report_version: number | null
          result: Json
          turso_available: boolean
          user_id: string
        }
        Insert: {
          case_id: string
          created_at?: string
          id?: string
          report_version?: number | null
          result: Json
          turso_available?: boolean
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          id?: string
          report_version?: number | null
          result?: Json
          turso_available?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_checks_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      era_reviews: {
        Row: {
          case_id: string
          created_at: string
          denial_reason: string | null
          era_text: string
          id: string
          model: string | null
          suggestions: Json
          user_id: string
        }
        Insert: {
          case_id: string
          created_at?: string
          denial_reason?: string | null
          era_text: string
          id?: string
          model?: string | null
          suggestions: Json
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          denial_reason?: string | null
          era_text?: string
          id?: string
          model?: string | null
          suggestions?: Json
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "era_reviews_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      extracted_data: {
        Row: {
          case_id: string
          created_at: string
          data: Json
          id: string
          model: string | null
          user_id: string
          version: number
        }
        Insert: {
          case_id: string
          created_at?: string
          data: Json
          id?: string
          model?: string | null
          user_id: string
          version?: number
        }
        Update: {
          case_id?: string
          created_at?: string
          data?: Json
          id?: string
          model?: string | null
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "extracted_data_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      practices: {
        Row: {
          created_at: string
          id: string
          name: string
          share_within_practice: boolean
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          share_within_practice?: boolean
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          share_within_practice?: boolean
        }
        Relationships: []
      }
      profiles: {
        Row: {
          approval_status: Database["public"]["Enums"]["approval_status"]
          approved_at: string | null
          approved_by: string | null
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          practice: string | null
          updated_at: string
        }
        Insert: {
          approval_status?: Database["public"]["Enums"]["approval_status"]
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          practice?: string | null
          updated_at?: string
        }
        Update: {
          approval_status?: Database["public"]["Enums"]["approval_status"]
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          practice?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      search_cache: {
        Row: {
          created_at: string
          expires_at: string
          hit_count: number
          query: string
          query_hash: string
          results: Json
        }
        Insert: {
          created_at?: string
          expires_at?: string
          hit_count?: number
          query: string
          query_hash: string
          results: Json
        }
        Update: {
          created_at?: string
          expires_at?: string
          hit_count?: number
          query?: string
          query_hash?: string
          results?: Json
        }
        Relationships: []
      }
      system_config: {
        Row: {
          is_secret: boolean
          key: string
          updated_at: string
          updated_by: string | null
          value: string | null
        }
        Insert: {
          is_secret?: boolean
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: string | null
        }
        Update: {
          is_secret?: boolean
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      bootstrap_first_admin: { Args: never; Returns: boolean }
      can_read_shared_case: { Args: { _case_id: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_approved: { Args: { _user_id: string }; Returns: boolean }
      same_practice_sharing: { Args: { _owner: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "auditor" | "coder"
      approval_status: "pending" | "approved" | "rejected"
      case_status: "draft" | "processing" | "coded" | "reviewed" | "exported"
      msg_role: "user" | "assistant" | "system"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "auditor", "coder"],
      approval_status: ["pending", "approved", "rejected"],
      case_status: ["draft", "processing", "coded", "reviewed", "exported"],
      msg_role: ["user", "assistant", "system"],
    },
  },
} as const

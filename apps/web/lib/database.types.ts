export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      accounts: {
        Row: {
          created_at: string | null;
          created_by: string | null;
          criticality_level: Database['public']['Enums']['criticality_level'];
          email: string | null;
          id: string;
          name: string;
          picture_url: string | null;
          public_data: Json;
          role: Database['public']['Enums']['app_role'];
          updated_at: string | null;
          updated_by: string | null;
        };
        Insert: {
          created_at?: string | null;
          created_by?: string | null;
          criticality_level?: Database['public']['Enums']['criticality_level'];
          email?: string | null;
          id?: string;
          name: string;
          picture_url?: string | null;
          public_data?: Json;
          role?: Database['public']['Enums']['app_role'];
          updated_at?: string | null;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string | null;
          created_by?: string | null;
          criticality_level?: Database['public']['Enums']['criticality_level'];
          email?: string | null;
          id?: string;
          name?: string;
          picture_url?: string | null;
          public_data?: Json;
          role?: Database['public']['Enums']['app_role'];
          updated_at?: string | null;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      audit_checklists: {
        Row: {
          content: Json;
          created_at: string | null;
          id: string;
          process_scope: string;
          source_document_ids: Json;
          standard: string;
          user_id: string | null;
        };
        Insert: {
          content?: Json;
          created_at?: string | null;
          id?: string;
          process_scope: string;
          source_document_ids?: Json;
          standard: string;
          user_id?: string | null;
        };
        Update: {
          content?: Json;
          created_at?: string | null;
          id?: string;
          process_scope?: string;
          source_document_ids?: Json;
          standard?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      audit_plans: {
        Row: {
          checklist_id: string;
          created_at: string | null;
          id: string;
          questions: Json;
          sampling_strategy: string;
        };
        Insert: {
          checklist_id: string;
          created_at?: string | null;
          id?: string;
          questions?: Json;
          sampling_strategy?: string;
        };
        Update: {
          checklist_id?: string;
          created_at?: string | null;
          id?: string;
          questions?: Json;
          sampling_strategy?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'audit_plans_checklist_id_fkey';
            columns: ['checklist_id'];
            isOneToOne: false;
            referencedRelation: 'audit_checklists';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_programs: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          program: Json;
          request: Json;
          standard: string;
          title: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          program: Json;
          request: Json;
          standard: string;
          title: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          program?: Json;
          request?: Json;
          standard?: string;
          title?: string;
        };
        Relationships: [];
      };
      audit_trail: {
        Row: {
          action: string;
          created_at: string | null;
          document_id: string | null;
          id: string;
          query: string | null;
          user_id: string | null;
        };
        Insert: {
          action: string;
          created_at?: string | null;
          document_id?: string | null;
          id?: string;
          query?: string | null;
          user_id?: string | null;
        };
        Update: {
          action?: string;
          created_at?: string | null;
          document_id?: string | null;
          id?: string;
          query?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'audit_trail_document_id_fkey';
            columns: ['document_id'];
            isOneToOne: false;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_messages: {
        Row: {
          confidence_level: string | null;
          content: string;
          created_at: string | null;
          id: string;
          role: string;
          session_id: string;
          sources: Json | null;
        };
        Insert: {
          confidence_level?: string | null;
          content: string;
          created_at?: string | null;
          id?: string;
          role: string;
          session_id: string;
          sources?: Json | null;
        };
        Update: {
          confidence_level?: string | null;
          content?: string;
          created_at?: string | null;
          id?: string;
          role?: string;
          session_id?: string;
          sources?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: 'chat_messages_session_id_fkey';
            columns: ['session_id'];
            isOneToOne: false;
            referencedRelation: 'chat_sessions';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_sessions: {
        Row: {
          created_at: string | null;
          id: string;
          title: string;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          title?: string;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          title?: string;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      continuous_improvement_insights: {
        Row: {
          created_at: string | null;
          id: string;
          linked_documents: Json;
          recommendation: string;
          recurring_finding: string;
          theme: string | null;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          linked_documents?: Json;
          recommendation: string;
          recurring_finding: string;
          theme?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          linked_documents?: Json;
          recommendation?: string;
          recurring_finding?: string;
          theme?: string | null;
        };
        Relationships: [];
      };
      document_chunks: {
        Row: {
          chunk_index: number;
          content: string;
          document_id: string;
          embedding: string | null;
          embedding_model_id: string | null;
          id: string;
          metadata: Json | null;
          token_count: number | null;
          tsv: unknown;
        };
        Insert: {
          chunk_index?: number;
          content: string;
          document_id: string;
          embedding?: string | null;
          embedding_model_id?: string | null;
          id?: string;
          metadata?: Json | null;
          token_count?: number | null;
          tsv?: unknown;
        };
        Update: {
          chunk_index?: number;
          content?: string;
          document_id?: string;
          embedding?: string | null;
          embedding_model_id?: string | null;
          id?: string;
          metadata?: Json | null;
          token_count?: number | null;
          tsv?: unknown;
        };
        Relationships: [
          {
            foreignKeyName: 'document_chunks_document_id_fkey';
            columns: ['document_id'];
            isOneToOne: false;
            referencedRelation: 'documents';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'document_chunks_embedding_model_id_fkey';
            columns: ['embedding_model_id'];
            isOneToOne: false;
            referencedRelation: 'embedding_models';
            referencedColumns: ['id'];
          },
        ];
      };
      documents: {
        Row: {
          chunk_count: number;
          criticality: Database['public']['Enums']['criticality_level'];
          doc_type: string | null;
          file_path: string;
          id: string;
          indexed_at: string | null;
          ingested_at: string | null;
          ingestion_error: string | null;
          ingestion_status: string;
          language: string | null;
          owner: string | null;
          review_due: string | null;
          site: string | null;
          source: string;
          title: string;
          updated_at: string | null;
          version: string | null;
        };
        Insert: {
          chunk_count?: number;
          criticality: Database['public']['Enums']['criticality_level'];
          doc_type?: string | null;
          file_path: string;
          id?: string;
          indexed_at?: string | null;
          ingested_at?: string | null;
          ingestion_error?: string | null;
          ingestion_status?: string;
          language?: string | null;
          owner?: string | null;
          review_due?: string | null;
          site?: string | null;
          source?: string;
          title: string;
          updated_at?: string | null;
          version?: string | null;
        };
        Update: {
          chunk_count?: number;
          criticality?: Database['public']['Enums']['criticality_level'];
          doc_type?: string | null;
          file_path?: string;
          id?: string;
          indexed_at?: string | null;
          ingested_at?: string | null;
          ingestion_error?: string | null;
          ingestion_status?: string;
          language?: string | null;
          owner?: string | null;
          review_due?: string | null;
          site?: string | null;
          source?: string;
          title?: string;
          updated_at?: string | null;
          version?: string | null;
        };
        Relationships: [];
      };
      eight_d_reports: {
        Row: {
          closed_on: string | null;
          created_at: string;
          created_by: string | null;
          criticality: Database['public']['Enums']['criticality_level'];
          customer: string;
          id: string;
          part: string;
          received_on: string;
          reference: string;
          report: Json;
          title: string;
          updated_at: string;
        };
        Insert: {
          closed_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          criticality?: Database['public']['Enums']['criticality_level'];
          customer: string;
          id?: string;
          part: string;
          received_on: string;
          reference: string;
          report?: Json;
          title: string;
          updated_at?: string;
        };
        Update: {
          closed_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          criticality?: Database['public']['Enums']['criticality_level'];
          customer?: string;
          id?: string;
          part?: string;
          received_on?: string;
          reference?: string;
          report?: Json;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      embedding_models: {
        Row: {
          created_at: string;
          dimension: number;
          document_prefix: string;
          id: string;
          is_active: boolean;
          model: string;
          provider: string;
          query_prefix: string;
        };
        Insert: {
          created_at?: string;
          dimension: number;
          document_prefix?: string;
          id: string;
          is_active?: boolean;
          model: string;
          provider: string;
          query_prefix?: string;
        };
        Update: {
          created_at?: string;
          dimension?: number;
          document_prefix?: string;
          id?: string;
          is_active?: boolean;
          model?: string;
          provider?: string;
          query_prefix?: string;
        };
        Relationships: [];
      };
      llm_config: {
        Row: {
          cloud_model: string;
          cloud_provider: string;
          deployment_mode: string;
          id: number;
          local_model: string;
          local_url: string;
          updated_at: string | null;
        };
        Insert: {
          cloud_model?: string;
          cloud_provider?: string;
          deployment_mode?: string;
          id?: number;
          local_model?: string;
          local_url?: string;
          updated_at?: string | null;
        };
        Update: {
          cloud_model?: string;
          cloud_provider?: string;
          deployment_mode?: string;
          id?: number;
          local_model?: string;
          local_url?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      memory_semantic: {
        Row: {
          category: string;
          created_at: string | null;
          fact: string;
          id: string;
          user_id: string;
        };
        Insert: {
          category?: string;
          created_at?: string | null;
          fact: string;
          id?: string;
          user_id: string;
        };
        Update: {
          category?: string;
          created_at?: string | null;
          fact?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      pfmea_reports: {
        Row: {
          ap_table_id: string | null;
          created_at: string | null;
          defects: Json;
          generated_content: string;
          id: string;
          invalid_rows: Json;
          process: string;
          product: string;
          rows: Json;
          template_ids: Json;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          ap_table_id?: string | null;
          created_at?: string | null;
          defects?: Json;
          generated_content?: string;
          id?: string;
          invalid_rows?: Json;
          process: string;
          product: string;
          rows?: Json;
          template_ids?: Json;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          ap_table_id?: string | null;
          created_at?: string | null;
          defects?: Json;
          generated_content?: string;
          id?: string;
          invalid_rows?: Json;
          process?: string;
          product?: string;
          rows?: Json;
          template_ids?: Json;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      quality_actions: {
        Row: {
          completed_on: string | null;
          created_at: string;
          created_by: string | null;
          due_date: string;
          eight_d_report_id: string | null;
          id: string;
          owner_name: string;
          pfmea_report_id: string | null;
          pfmea_row_id: string | null;
          process: string;
          source: Database['public']['Enums']['action_source'];
          source_ref: string | null;
          status: Database['public']['Enums']['action_status'];
          title: string;
          updated_at: string;
        };
        Insert: {
          completed_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          due_date: string;
          eight_d_report_id?: string | null;
          id?: string;
          owner_name: string;
          pfmea_report_id?: string | null;
          pfmea_row_id?: string | null;
          process: string;
          source: Database['public']['Enums']['action_source'];
          source_ref?: string | null;
          status?: Database['public']['Enums']['action_status'];
          title: string;
          updated_at?: string;
        };
        Update: {
          completed_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          due_date?: string;
          eight_d_report_id?: string | null;
          id?: string;
          owner_name?: string;
          pfmea_report_id?: string | null;
          pfmea_row_id?: string | null;
          process?: string;
          source?: Database['public']['Enums']['action_source'];
          source_ref?: string | null;
          status?: Database['public']['Enums']['action_status'];
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'quality_actions_eight_d_report_id_fkey';
            columns: ['eight_d_report_id'];
            isOneToOne: false;
            referencedRelation: 'eight_d_reports';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'quality_actions_pfmea_report_id_fkey';
            columns: ['pfmea_report_id'];
            isOneToOne: false;
            referencedRelation: 'pfmea_reports';
            referencedColumns: ['id'];
          },
        ];
      };
      reindex_jobs: {
        Row: {
          created_at: string;
          done_chunks: number;
          error: string | null;
          id: number;
          status: string;
          target_model_id: string;
          total_chunks: number;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          done_chunks?: number;
          error?: string | null;
          id?: never;
          status?: string;
          target_model_id: string;
          total_chunks?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          done_chunks?: number;
          error?: string | null;
          id?: never;
          status?: string;
          target_model_id?: string;
          total_chunks?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'reindex_jobs_target_model_id_fkey';
            columns: ['target_model_id'];
            isOneToOne: false;
            referencedRelation: 'embedding_models';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      admin_set_user_access: {
        Args: {
          new_criticality?: Database['public']['Enums']['criticality_level'];
          new_role?: Database['public']['Enums']['app_role'];
          target_user_id: string;
        };
        Returns: undefined;
      };
      complete_reindex_job: { Args: { job_id: number }; Returns: undefined };
      criticality_order: {
        Args: { level: Database['public']['Enums']['criticality_level'] };
        Returns: number;
      };
      current_user_criticality: {
        Args: never;
        Returns: Database['public']['Enums']['criticality_level'];
      };
      current_user_role: {
        Args: never;
        Returns: Database['public']['Enums']['app_role'];
      };
      last_audit_activity: {
        Args: never;
        Returns: {
          last_at: string;
          user_id: string;
        }[];
      };
      open_quality_actions: {
        Args: never;
        Returns: {
          action_priority: string;
          due_date: string;
          id: string;
          owner_name: string;
          process: string;
          source: Database['public']['Enums']['action_source'];
          source_ref: string;
          status: Database['public']['Enums']['action_status'];
          title: string;
        }[];
      };
      replace_document_chunks: {
        Args: { p_chunks: Json; p_document_id: string; p_model_id: string };
        Returns: number;
      };
      request_embedding_model_switch: {
        Args: { target_model_id: string };
        Returns: number;
      };
      search_chunks_bm25: {
        Args: {
          b?: number;
          k1?: number;
          match_count?: number;
          search_query: string;
        };
        Returns: {
          chunk_id: string;
          chunk_index: number;
          content: string;
          document_id: string;
          metadata: Json;
          score: number;
        }[];
      };
      search_chunks_fulltext: {
        Args: { match_count?: number; search_query: string };
        Returns: {
          chunk_id: string;
          chunk_index: number;
          content: string;
          document_id: string;
          metadata: Json;
          rank: number;
        }[];
      };
      search_chunks_hybrid: {
        Args: {
          fulltext_weight?: number;
          match_count?: number;
          query_embedding: string;
          query_model_id: string;
          search_query: string;
          similarity_threshold?: number;
          vector_weight?: number;
        };
        Returns: {
          chunk_id: string;
          chunk_index: number;
          combined_score: number;
          content: string;
          doc_criticality: Database['public']['Enums']['criticality_level'];
          doc_language: string;
          doc_site: string;
          doc_title: string;
          doc_type: string;
          doc_version: string;
          document_id: string;
          fulltext_rank: number;
          metadata: Json;
          similarity: number;
        }[];
      };
      search_chunks_vector: {
        Args: {
          match_count?: number;
          query_embedding: string;
          query_model_id: string;
          similarity_threshold?: number;
        };
        Returns: {
          chunk_id: string;
          chunk_index: number;
          content: string;
          document_id: string;
          metadata: Json;
          similarity: number;
        }[];
      };
      tsvector_token_count: { Args: { v: unknown }; Returns: number };
    };
    Enums: {
      action_source: 'pfmea' | '8d' | 'audit';
      action_status: 'open' | 'in_progress' | 'done';
      app_role: 'admin' | 'user';
      criticality_level: 'low' | 'medium' | 'high';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  'public'
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] &
        DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] &
        DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      action_source: ['pfmea', '8d', 'audit'],
      action_status: ['open', 'in_progress', 'done'],
      app_role: ['admin', 'user'],
      criticality_level: ['low', 'medium', 'high'],
    },
  },
} as const;

// The names of the pictures the pages can draw, for the check of a design that names one. The pictures are in web/src/ui/vendor/icons.
const NAMES: Readonly<Record<string, string>> = {
  utility: `
    activity ad_set add adjust_value alert all anchor animal_and_nature answer apex approval apps arrow_bottom arrow_left arrow_right arrow_top arrowdown
    arrowup assignment attach automate back ban bold bookmark bookmark_alt bottom_align bottom_group_alignment breadcrumbs broadcast brush bucket builder
    button_choice call campaign capacity_plan center_align center_align_text change_owner change_record_type chart chat check checkin checkout chevrondown
    chevronleft chevronright chevronup choice clear clock close collapse_all collection_variable color_swatch comments company component_customization
    connected_apps constant contact contact_request contract contract_alt copy copy_to_clipboard crossfilter currency currency_input custom_apps cut dash
    database date_input date_time dayview delete desktop desktop_and_phone dialing display_rich_text display_text dock_panel donut_chart down download
    drag drag_and_drop edit edit_form education email email_open end_call enter error event expand expand_all expand_alt fallback favorite favorite_alt
    feed file filter filterList filter_criteria flow formula forward forward_up frozen full_width_view global_constant graph groups help hide hierarchy
    home identity image inbox incoming_call info info_alt inspector_panel integration internal_share italic jump_to_bottom jump_to_top justify_text kanban
    keyboard_dismiss knowledge_base label layers layout left left_align left_align_text level_down level_up light_bulb lightning_extension like line_chart
    link linked list live_message location lock log_a_call logout loop magicwand merge merge_field metrics middle_align minimize_window missed_call money
    moneybag more move multi_picklist multi_select_checkbox new new_direct_message new_window news note notebook notification number_input office365
    offline open open_folder opened_folder org_chart outbound_call outcome package page palette paste pause people phone_landscape phone_portrait photo
    picklist picklist_type pin pinned play pop_in preview priority process push puzzle question question_mark quick_text quotation_marks radio_button
    rating record record_create record_delete record_lookup record_update redo refresh relate remove_formatting remove_link replace reply reply_all
    reset_password resource_territory retweet richtextbulletedlist richtextindent richtextnumberedlist richtextoutdent right right_align right_align_text
    rotate routing_offline rows rules save screen search send settings setup share share_post shield shopping_bag shortcuts side_list signpost skip
    smiley_and_people sort sort_ascending sort_policy spinner standard_objects stop strategy strikethrough success summary summarydetail switch
    system_and_global_variable table table_settings tablet_landscape tablet_portrait tabset task text text_background_color text_color text_template
    textarea textbox threedots threedots_vertical thunder tile_card_list toggle toggle_panel_bottom toggle_panel_left toggle_panel_right top_align topic
    topic2 touch_action tracker trail trending turn_off_notifications type_tool undelete undeprecate underline undo unlinked unlock unmuted up upload user
    user_role variable voicemail_drop volume_high waits warning weeklyview world yubi_key zoomin zoomout`,
  standard: `
    account action_list_component actions_and_buttons activations address announcement apex app approval apps asset_object assigned_resource assignment
    business_hours calibration call call_history campaign campaign_members canvas capacity_plan case category change_request choice client coaching
    code_playground collection_variable connected_apps contact contact_list contract currency custom custom_component_task custom_notification customers
    dashboard dashboard_component data_model data_streams dataset date_input date_time decision default display_rich_text display_text document email
    empty entity environment_hub event events feed feedback file filter flow folder form formula generic_loading goals group_loading groups hierarchy home
    household incident individual insights instore_locations investment_account iot_context kanban knowledge lead lead_insights lead_list
    lightning_component lightning_usage link list_email live_chat location log_a_call logging loop marketing_actions merge messaging_session metrics
    multi_picklist multi_select_checkbox news note number_input opportunity opportunity_splits orders output partners password people performance
    person_account picklist_choice picklist_type poll portal post price_books process product proposition queue quick_text quotes radio_button
    read_receipts recent record record_create record_delete record_lookup record_update recycle_bin related_list relationship report report_type
    reset_password return_order sales_cadence sales_path scan_card screen search section settings setup_modal slider social solution sort stage steps
    store strategy system_and_global_variable table task task2 team_member text text_template textarea textbox thanks timesheet timeslot today toggle
    topic topic2 unmatched user user_role variable visits waits work_order work_queue`,
  custom: `
    custom1 custom10 custom100 custom101 custom102 custom103 custom104 custom105 custom106 custom107 custom108 custom109 custom11 custom110 custom111
    custom112 custom113 custom12 custom13 custom14 custom15 custom16 custom17 custom18 custom19 custom2 custom20 custom21 custom22 custom23 custom24
    custom25 custom26 custom27 custom28 custom29 custom3 custom30 custom31 custom32 custom33 custom34 custom35 custom36 custom37 custom38 custom39 custom4
    custom40 custom41 custom42 custom43 custom44 custom45 custom46 custom47 custom48 custom49 custom5 custom50 custom51 custom52 custom53 custom54
    custom55 custom56 custom57 custom58 custom59 custom6 custom60 custom61 custom62 custom63 custom64 custom65 custom66 custom67 custom68 custom69 custom7
    custom70 custom71 custom72 custom73 custom74 custom75 custom76 custom77 custom78 custom79 custom8 custom80 custom81 custom82 custom83 custom84
    custom85 custom86 custom87 custom88 custom89 custom9 custom90 custom91 custom92 custom93 custom94 custom95 custom96 custom97 custom98 custom99`,
  action: `
    add_contact add_file add_relationship announcement apex approval back bug call canvas change_owner change_record_type check clone close defer delete
    description dial_in download edit edit_groups edit_relationship email fallback filter flow follow following freeze_user goal google_news info
    join_group lead_convert leave_group log_a_call log_event manage_perm_sets map more new new_account new_campaign new_case new_child_case new_contact
    new_event new_group new_lead new_note new_notebook new_opportunity new_person_account new_task password_unlock preview priority question_post_action
    quote record refresh reject remove remove_relationship reset_password script share share_file share_link share_poll share_post share_thanks sort
    submit_for_approval update update_status upload user user_activation view_relationship web_link`,
};

const KNOWN: ReadonlySet<string> = new Set(Object.entries(NAMES).flatMap(([set, names]) => names.trim().split(/\s+/).map((name) => `${set}:${name}`)));

/** Whether the pages have this picture: `utility:chart`. */
export const isIcon = (icon: string): boolean => KNOWN.has(icon);
export const ICONS: readonly string[] = [...KNOWN];

CREATE TABLE IF NOT EXISTS company_insurance_verification_audit (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    insurance_fundamental_id BIGINT UNSIGNED NOT NULL,
    admin_user_id BIGINT UNSIGNED NOT NULL,
    previous_status ENUM('PENDING', 'VERIFIED', 'REJECTED') NOT NULL,
    new_status ENUM('VERIFIED', 'REJECTED') NOT NULL,
    review_note VARCHAR(1000) NOT NULL,
    reviewed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_insurance_audit_fundamental (insurance_fundamental_id),
    KEY idx_insurance_audit_admin (admin_user_id),
    CONSTRAINT fk_insurance_audit_fundamental
        FOREIGN KEY (insurance_fundamental_id)
        REFERENCES company_insurance_fundamentals(id)
        ON DELETE RESTRICT,
    CONSTRAINT fk_insurance_audit_admin
        FOREIGN KEY (admin_user_id)
        REFERENCES users(id)
        ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS fine_waivers;
DROP TABLE IF EXISTS fines;
DROP TABLE IF EXISTS reservations;
DROP TABLE IF EXISTS loans;
DROP TABLE IF EXISTS book_copies;
DROP TABLE IF EXISTS books;
DROP TABLE IF EXISTS book_types;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS roles;
DROP TABLE IF EXISTS member_types;
DROP TABLE IF EXISTS audit_events;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------- Reference / RBAC ----------
CREATE TABLE roles (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL UNIQUE, -- ADMIN, LIBRARIAN, MEMBER
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE member_types (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL UNIQUE, -- FACULTY, RESEARCH_SCHOLAR, STUDENT
  priority_rank INT NOT NULL,        -- lower number = higher priority
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_member_type_rank (priority_rank)
) ENGINE=InnoDB;

CREATE TABLE users (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  role_id BIGINT NOT NULL,
  member_type_id BIGINT NULL, -- only for member users
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id),
  CONSTRAINT fk_users_member_type FOREIGN KEY (member_type_id) REFERENCES member_types(id)
) ENGINE=InnoDB;

-- ---------- Catalog ----------
CREATE TABLE book_types (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL UNIQUE -- NORMAL, REFERENCE, RARE etc.
) ENGINE=InnoDB;

CREATE TABLE books (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  isbn VARCHAR(20) NULL,
  title VARCHAR(255) NOT NULL,
  author VARCHAR(255) NULL,
  publisher VARCHAR(255) NULL,
  edition VARCHAR(50) NULL,
  book_type_id BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_books_title (title),
  INDEX idx_books_author (author),
  INDEX idx_books_isbn (isbn),
  CONSTRAINT fk_books_book_type FOREIGN KEY (book_type_id) REFERENCES book_types(id)
) ENGINE=InnoDB;


CREATE TABLE book_copies (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  book_id BIGINT NOT NULL,
  barcode VARCHAR(80) NOT NULL UNIQUE,
  status ENUM('AVAILABLE','ISSUED','RESERVED','LOST','MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_copies_book_status (book_id, status),
  CONSTRAINT fk_copies_book FOREIGN KEY (book_id) REFERENCES books(id)
) ENGINE=InnoDB;


CREATE TABLE loans (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL,
  copy_id BIGINT NOT NULL,
  issued_by BIGINT NOT NULL,
  issued_at DATETIME NOT NULL,
  due_at DATETIME NOT NULL,
  returned_at DATETIME NULL,
  return_received_by BIGINT NULL, 
  renew_count INT NOT NULL DEFAULT 0,
  status ENUM('OPEN','CLOSED') NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  
  UNIQUE KEY uq_open_loan_per_copy (copy_id, status),

  INDEX idx_loans_user_status (user_id, status),
  INDEX idx_loans_due_at (due_at),

  CONSTRAINT fk_loans_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_loans_copy FOREIGN KEY (copy_id) REFERENCES book_copies(id),
  CONSTRAINT fk_loans_issued_by FOREIGN KEY (issued_by) REFERENCES users(id),
  CONSTRAINT fk_loans_return_received_by FOREIGN KEY (return_received_by) REFERENCES users(id)
) ENGINE=InnoDB;


CREATE TABLE reservations (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  book_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  status ENUM('ACTIVE','FULFILLED','CANCELLED','EXPIRED') NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME NOT NULL,        
  expires_at DATETIME NULL,             
  fulfilled_at DATETIME NULL,
  cancelled_at DATETIME NULL,

  
  UNIQUE KEY uq_active_reservation (book_id, user_id, status),

  INDEX idx_res_book_status_created (book_id, status, created_at),
  INDEX idx_res_user_status (user_id, status),

  CONSTRAINT fk_res_book FOREIGN KEY (book_id) REFERENCES books(id),
  CONSTRAINT fk_res_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;


CREATE TABLE fines (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  loan_id BIGINT NOT NULL UNIQUE,
  computed_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00, 
  final_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,    
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  last_computed_at DATETIME NOT NULL,
  stopped_at DATETIME NULL, 
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fines_loan FOREIGN KEY (loan_id) REFERENCES loans(id)
) ENGINE=InnoDB;

CREATE TABLE fine_waivers (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  fine_id BIGINT NOT NULL,
  waived_by BIGINT NOT NULL, 
  amount DECIMAL(10,2) NOT NULL,
  reason VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL,
  CONSTRAINT fk_waivers_fine FOREIGN KEY (fine_id) REFERENCES fines(id),
  CONSTRAINT fk_waivers_user FOREIGN KEY (waived_by) REFERENCES users(id)
) ENGINE=InnoDB;


CREATE TABLE notifications (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL,
  type ENUM('RESERVATION_READY','RESERVATION_EXPIRED','GENERAL') NOT NULL,
  payload_json JSON NOT NULL,
  created_at DATETIME NOT NULL,
  read_at DATETIME NULL,
  INDEX idx_notify_user_read (user_id, read_at),
  CONSTRAINT fk_notify_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- ---------- Audit trail ----------
CREATE TABLE audit_events (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  actor_user_id BIGINT NULL, 
  event_type VARCHAR(80) NOT NULL, 
  entity_type VARCHAR(80) NOT NULL, 
  entity_id BIGINT NOT NULL,
  payload_json JSON NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_audit_entity (entity_type, entity_id),
  INDEX idx_audit_created_at (created_at),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB;


INSERT INTO roles (name) VALUES ('ADMIN'), ('LIBRARIAN'), ('MEMBER');

INSERT INTO member_types (name, priority_rank)
VALUES ('FACULTY', 1), ('RESEARCH_SCHOLAR', 2), ('STUDENT', 3);

INSERT INTO book_types (name) VALUES ('NORMAL'), ('REFERENCE'), ('RARE');